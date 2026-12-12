package ua.vtc.rozklad.core.journal.internal.controlperiod;

import jakarta.persistence.EntityManager;
import jakarta.persistence.Tuple;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collection;
import java.util.EnumSet;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.OptionalLong;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;
import org.springframework.stereotype.Component;
import ua.vtc.rozklad.core.calendar.PeriodKind;
import ua.vtc.rozklad.core.journal.ColumnKind;
import ua.vtc.rozklad.core.journal.ColumnState;
import ua.vtc.rozklad.core.journal.MarkAverageMode;
import ua.vtc.rozklad.core.journal.internal.controlperiod.ControlPeriodCalculator.Column;
import ua.vtc.rozklad.core.journal.internal.controlperiod.ControlPeriodGrid.Entry;

/**
 * Rows of {@code control_period_config} and {@code control_period_source} (V2_205), read and written with native
 * SQL: the journal keeps its entities in the module's base package, and a КП configuration is a small value of one
 * column rather than an aggregate. Each read is one statement whatever the number of columns. Writes run in the
 * caller's transaction, under the gradebook's row lock; {@link #updateSettings} is the optimistic lock of a
 * configuration (its {@code version}).
 */
@Component
public class ControlPeriodStore {

    private static final String SELECT = """
            SELECT cfg.column_id AS column_id, cfg.gradebook_id AS gradebook_id, cfg.period_id AS period_id,
                   cfg.number AS number, cfg.period_title AS period_title, cfg.starts_on AS starts_on,
                   cfg.ends_on AS ends_on, cfg.detached AS detached, cfg.source_mode AS source_mode,
                   array_to_string(cfg.include_kinds, ',') AS include_kinds, cfg.rounding AS rounding,
                   cfg.decimals AS decimals, cfg.min_grades AS min_grades, cfg.version AS version,
                   cfg.updated_at AS updated_at,
                   (SELECT string_agg(src.source_column_id::text || ':' || src.included::text, ',')
                    FROM control_period_source src WHERE src.column_id = cfg.column_id) AS marked
            FROM control_period_config cfg
            """;

    /**
     * The КП periods of the semester that apply to the group (scope ALL, its course, or the group itself) and the
     * stored configurations of the gradebooks, in one statement (the column sync's budget): rows {@code P} and
     * {@code C}. The same statement carries what the finals' columns need (lane 3-1a): the semester's last day
     * ({@code S}), the gradebooks' SEMESTER_FINAL and EXAM columns with whether they hold cells ({@code F}) and the
     * gradebooks whose control form is an exam ({@code X}: the own formula's form, otherwise the strongest of the
     * load items).
     */
    private static final String SYNC_STATE = """
            SELECT 'P' AS row_kind, p.id AS period_id, NULL AS column_id, NULL AS gradebook_id, NULL AS number,
                   p.title AS title, p.starts_on AS starts_on, p.ends_on AS ends_on, false AS detached
            FROM calendar_period p
            WHERE p.semester_id = :semesterId AND p.kind_id = :kindId
              AND (p.scope = 'ALL'
                   OR p.scope = 'COURSES'
                      AND (SELECT CAST(sg.course AS smallint) FROM student_group sg WHERE sg.id = :groupId)
                          = ANY (p.courses)
                   OR p.scope = 'GROUPS' AND EXISTS (SELECT 1 FROM calendar_period_group pg
                                                     WHERE pg.period_id = p.id AND pg.group_id = :groupId))
            UNION ALL
            SELECT 'C', cfg.period_id, cfg.column_id, cfg.gradebook_id, cfg.number, cfg.period_title, cfg.starts_on,
                   cfg.ends_on, cfg.detached
            FROM control_period_config cfg
            WHERE cfg.gradebook_id IN (:gradebookIds)
            UNION ALL
            SELECT 'S', NULL, NULL, NULL, NULL, NULL, s.ends_on, s.ends_on, false
            FROM semester s WHERE s.id = :semesterId
            UNION ALL
            SELECT 'F', NULL, c.id, c.gradebook_id, NULL, c.kind, c.anchor_date, c.anchor_date,
                   EXISTS (SELECT 1 FROM journal_entry e WHERE e.column_id = c.id)
            FROM journal_column c
            WHERE c.gradebook_id IN (:gradebookIds) AND c.kind IN ('SEMESTER_FINAL', 'EXAM')
            UNION ALL
            SELECT 'X', NULL, NULL, g.id, NULL, NULL, NULL, NULL, false
            FROM gradebook g LEFT JOIN final_formula f ON f.gradebook_id = g.id
            WHERE g.id IN (:gradebookIds)
              AND coalesce(f.control_form,
                           (SELECT CASE WHEN bool_or(li.control_form = 'EXAM') THEN 'EXAM' ELSE 'OTHER' END
                            FROM load_item li WHERE li.semester_id = g.semester_id AND li.group_id = g.group_id
                              AND li.discipline_id = g.discipline_id)) = 'EXAM'
            """;

    /** Every column of the gradebooks as a КП source sees it, in grid order (date, position, subgroup). */
    private static final String SOURCES = """
            SELECT c.id AS id, c.gradebook_id AS gradebook_id, c.kind AS kind, c.state AS state,
                   coalesce(c.slot_date, c.anchor_date) AS date, c.counts_in_average AS counts
            FROM journal_column c
            WHERE c.gradebook_id IN (:ids)
            ORDER BY c.gradebook_id, coalesce(c.slot_date, c.anchor_date), c.position, c.subgroup_number
            """;

    /** Every cell of the gradebooks with its mark's average mode and value. */
    private static final String CELLS = """
            SELECT e.gradebook_id AS gradebook_id, e.column_id AS column_id, e.student_id AS student_id,
                   e.grade AS grade, m.average_mode AS mark_mode, m.numeric_value AS mark_value,
                   e.override_reason AS override_reason
            FROM journal_entry e LEFT JOIN journal_mark m ON m.id = e.mark_id
            WHERE e.gradebook_id IN (:ids)
            """;

    private final EntityManager entityManager;

    ControlPeriodStore(EntityManager entityManager) {
        this.entityManager = entityManager;
    }

    /** The configurations of these columns by column id (one statement; none for an empty list). */
    public Map<UUID, StoredConfig> byColumns(Collection<UUID> columnIds) {
        if (columnIds.isEmpty()) {
            return Map.of();
        }
        return select("WHERE cfg.column_id IN (:ids)", columnIds);
    }

    /** The configurations of every КП column of these gradebooks by column id (one statement). */
    public Map<UUID, StoredConfig> byGradebooks(Collection<UUID> gradebookIds) {
        if (gradebookIds.isEmpty()) {
            return Map.of();
        }
        return select("WHERE cfg.gradebook_id IN (:ids)", gradebookIds);
    }

    private Map<UUID, StoredConfig> select(String where, Collection<UUID> ids) {
        @SuppressWarnings("unchecked")
        List<Tuple> rows = entityManager.createNativeQuery(SELECT + where, Tuple.class)
                .setParameter("ids", ids)
                .getResultList();
        Map<UUID, StoredConfig> found = new LinkedHashMap<>();
        for (Tuple row : rows) {
            StoredConfig config = config(row);
            found.put(config.columnId(), config);
        }
        return found;
    }

    /** The columns of the gradebooks as КП sources, by gradebook id, in grid order (one statement). */
    public Map<UUID, List<Column>> sources(Collection<UUID> gradebookIds) {
        if (gradebookIds.isEmpty()) {
            return Map.of();
        }
        @SuppressWarnings("unchecked")
        List<Tuple> rows = entityManager.createNativeQuery(SOURCES, Tuple.class)
                .setParameter("ids", gradebookIds)
                .getResultList();
        Map<UUID, List<Column>> found = new LinkedHashMap<>();
        for (Tuple row : rows) {
            found.computeIfAbsent(uuid(row.get("gradebook_id")), id -> new ArrayList<>())
                    .add(new Column(uuid(row.get("id")), ColumnKind.valueOf(text(row.get("kind"))),
                            ColumnState.valueOf(text(row.get("state"))), date(row.get("date")),
                            Boolean.TRUE.equals(row.get("counts"))));
        }
        return found;
    }

    /** The cells of the gradebooks with what their marks mean for averages, by gradebook id (one statement). */
    public Map<UUID, List<Entry>> cells(Collection<UUID> gradebookIds) {
        if (gradebookIds.isEmpty()) {
            return Map.of();
        }
        @SuppressWarnings("unchecked")
        List<Tuple> rows = entityManager.createNativeQuery(CELLS, Tuple.class)
                .setParameter("ids", gradebookIds)
                .getResultList();
        Map<UUID, List<Entry>> found = new LinkedHashMap<>();
        for (Tuple row : rows) {
            Object grade = row.get("grade");
            String mode = text(row.get("mark_mode"));
            Object value = row.get("mark_value");
            found.computeIfAbsent(uuid(row.get("gradebook_id")), id -> new ArrayList<>())
                    .add(new Entry(uuid(row.get("column_id")), uuid(row.get("student_id")),
                            grade == null ? null : ((Number) grade).intValue(),
                            mode == null ? null : MarkAverageMode.valueOf(mode),
                            value == null ? null : new BigDecimal(value.toString()),
                            text(row.get("override_reason"))));
        }
        return found;
    }

    /** What the column sync needs: the semester's КП periods of the group and the gradebooks' configurations. */
    public SyncState syncState(UUID semesterId, UUID groupId, Collection<UUID> gradebookIds) {
        @SuppressWarnings("unchecked")
        List<Tuple> rows = entityManager.createNativeQuery(SYNC_STATE, Tuple.class)
                .setParameter("semesterId", semesterId)
                .setParameter("kindId", PeriodKind.CONTROL_PERIOD_ID)
                .setParameter("groupId", groupId)
                .setParameter("gradebookIds", gradebookIds)
                .getResultList();
        List<CalendarControlPeriod> periods = new ArrayList<>();
        List<SyncedConfig> configs = new ArrayList<>();
        List<FinalColumn> finals = new ArrayList<>();
        Set<UUID> exams = new HashSet<>();
        LocalDate semesterEnd = null;
        for (Tuple row : rows) {
            switch (text(row.get("row_kind"))) {
                case "S" -> semesterEnd = date(row.get("ends_on"));
                case "F" -> finals.add(new FinalColumn(uuid(row.get("column_id")), uuid(row.get("gradebook_id")),
                        ColumnKind.valueOf(text(row.get("title"))), date(row.get("starts_on")),
                        Boolean.TRUE.equals(row.get("detached"))));
                case "X" -> exams.add(uuid(row.get("gradebook_id")));
                case "P" -> periods.add(period(row));
                default -> configs.add(new SyncedConfig(uuid(row.get("column_id")), uuid(row.get("gradebook_id")),
                        (int) number(row.get("number")), period(row), Boolean.TRUE.equals(row.get("detached"))));
            }
        }
        return new SyncState(periods, configs, semesterEnd, finals, exams);
    }

    private static CalendarControlPeriod period(Tuple row) {
        return new CalendarControlPeriod(uuid(row.get("period_id")), text(row.get("title")),
                date(row.get("starts_on")), date(row.get("ends_on")));
    }

    /** A new configuration with the defaults over the period ({@link ControlPeriodSettings#defaults}). */
    public void insert(UUID columnId, UUID gradebookId, CalendarControlPeriod period, int number, Instant now) {
        ControlPeriodSettings defaults = ControlPeriodSettings.defaults(period.startsOn(), period.endsOn());
        entityManager.createNativeQuery("""
                        INSERT INTO control_period_config (column_id, gradebook_id, period_id, number, period_title,
                            starts_on, ends_on, detached, source_mode, include_kinds, rounding, decimals, min_grades,
                            created_at, updated_at, version)
                        VALUES (:columnId, :gradebookId, :periodId, :number, :title, :startsOn, :endsOn, false,
                                :mode, string_to_array(:kinds, ','), :rounding, :decimals, :minGrades, :now, :now, 0)
                        """)
                .setParameter("columnId", columnId)
                .setParameter("gradebookId", gradebookId)
                .setParameter("periodId", period.id())
                .setParameter("number", number)
                .setParameter("title", period.title())
                .setParameter("startsOn", period.startsOn())
                .setParameter("endsOn", period.endsOn())
                .setParameter("mode", defaults.mode().name())
                .setParameter("kinds", kinds(defaults.includeKinds()))
                .setParameter("rounding", defaults.rounding().name())
                .setParameter("decimals", defaults.decimals())
                .setParameter("minGrades", defaults.minGrades())
                .setParameter("now", now)
                .executeUpdate();
    }

    /**
     * The calendar moved, renamed, renumbered, detached or re-attached the КП: the bounds the computation uses
     * change, so the version grows too (a dialog opened before gets 409 on save). A detached column turns ORPHANED
     * (read-only, as a pair that left the timetable) and a re-attached one ACTIVE again; a HIDDEN one stays hidden.
     */
    public void calendarChanged(UUID columnId, int number, CalendarControlPeriod period, boolean detached,
                                Instant now) {
        entityManager.createNativeQuery("""
                        UPDATE control_period_config
                        SET number = :number, period_title = :title, starts_on = :startsOn, ends_on = :endsOn,
                            detached = :detached, updated_at = :now, version = version + 1
                        WHERE column_id = :columnId
                        """)
                .setParameter("columnId", columnId)
                .setParameter("number", number)
                .setParameter("title", period.title())
                .setParameter("startsOn", period.startsOn())
                .setParameter("endsOn", period.endsOn())
                .setParameter("detached", detached)
                .setParameter("now", now)
                .executeUpdate();
        entityManager.createNativeQuery("""
                        UPDATE journal_column
                        SET state = :to, updated_at = :now, version = version + 1
                        WHERE id = :columnId AND kind = 'CONTROL_PERIOD' AND state = :from
                        """)
                .setParameter("columnId", columnId)
                .setParameter("from", detached ? "ACTIVE" : "ORPHANED")
                .setParameter("to", detached ? "ORPHANED" : "ACTIVE")
                .setParameter("now", now)
                .executeUpdate();
    }

    /**
     * The teacher's settings, if the stored version is still {@code version}; the ticked and unticked columns are
     * replaced as a whole.
     *
     * @return the new version, empty when the stored version differs (stale)
     */
    public OptionalLong updateSettings(UUID columnId, long version, ControlPeriodSettings settings,
                                                 Instant now) {
        @SuppressWarnings("unchecked")
        List<Object> updated = entityManager.createNativeQuery("""
                        UPDATE control_period_config
                        SET source_mode = :mode, include_kinds = string_to_array(:kinds, ','), rounding = :rounding,
                            decimals = :decimals, min_grades = :minGrades, updated_at = :now, version = version + 1
                        WHERE column_id = :columnId AND version = :version
                        RETURNING version
                        """)
                .setParameter("columnId", columnId)
                .setParameter("version", version)
                .setParameter("mode", settings.mode().name())
                .setParameter("kinds", kinds(settings.includeKinds()))
                .setParameter("rounding", settings.rounding().name())
                .setParameter("decimals", settings.decimals())
                .setParameter("minGrades", settings.minGrades())
                .setParameter("now", now)
                .getResultList();
        if (updated.isEmpty()) {
            return OptionalLong.empty();
        }
        entityManager.createNativeQuery("DELETE FROM control_period_source WHERE column_id = :columnId")
                .setParameter("columnId", columnId)
                .executeUpdate();
        for (Map.Entry<UUID, Boolean> marked : settings.marked().entrySet()) {
            entityManager.createNativeQuery("""
                            INSERT INTO control_period_source (column_id, source_column_id, included)
                            VALUES (:columnId, :sourceId, :included)
                            """)
                    .setParameter("columnId", columnId)
                    .setParameter("sourceId", marked.getKey())
                    .setParameter("included", marked.getValue())
                    .executeUpdate();
        }
        return OptionalLong.of(number(updated.getFirst()));
    }

    private static StoredConfig config(Tuple row) {
        Map<UUID, Boolean> marked = new LinkedHashMap<>();
        String pairs = text(row.get("marked"));
        if (pairs != null && !pairs.isBlank()) {
            for (String pair : pairs.split(",")) {
                int colon = pair.indexOf(':');
                marked.put(UUID.fromString(pair.substring(0, colon)), Boolean.parseBoolean(pair.substring(colon + 1)));
            }
        }
        LocalDate startsOn = date(row.get("starts_on"));
        LocalDate endsOn = date(row.get("ends_on"));
        ControlPeriodSettings settings = new ControlPeriodSettings(SourceMode.valueOf(text(row.get("source_mode"))),
                parseKinds(text(row.get("include_kinds"))), Rounding.valueOf(text(row.get("rounding"))),
                (int) number(row.get("decimals")), (int) number(row.get("min_grades")), startsOn, endsOn, marked);
        return new StoredConfig(uuid(row.get("column_id")), uuid(row.get("gradebook_id")),
                uuid(row.get("period_id")), (int) number(row.get("number")), text(row.get("period_title")),
                Boolean.TRUE.equals(row.get("detached")), settings, number(row.get("version")),
                instant(row.get("updated_at")));
    }

    static String kinds(Set<ColumnKind> kinds) {
        return kinds.stream().sorted().map(Enum::name).collect(Collectors.joining(","));
    }

    static Set<ColumnKind> parseKinds(String text) {
        if (text == null || text.isBlank()) {
            return Set.of();
        }
        EnumSet<ColumnKind> kinds = EnumSet.noneOf(ColumnKind.class);
        Arrays.stream(text.split(",")).map(String::strip).map(ColumnKind::valueOf).forEach(kinds::add);
        return kinds;
    }

    private static UUID uuid(Object value) {
        return value == null ? null : value instanceof UUID id ? id : UUID.fromString(value.toString());
    }

    private static LocalDate date(Object value) {
        return switch (value) {
            case null -> null;
            case LocalDate date -> date;
            case java.sql.Date date -> date.toLocalDate();
            default -> LocalDate.parse(value.toString());
        };
    }

    private static Instant instant(Object value) {
        return switch (value) {
            case null -> null;
            case Instant instant -> instant;
            case OffsetDateTime time -> time.toInstant();
            case java.sql.Timestamp timestamp -> timestamp.toInstant();
            default -> throw new IllegalArgumentException("not a timestamp: " + value.getClass());
        };
    }

    private static long number(Object value) {
        return value == null ? 0 : ((Number) value).longValue();
    }

    private static String text(Object value) {
        return value == null ? null : value.toString();
    }

    /** A КП period of the calendar (or the bounds a configuration keeps of it). */
    public record CalendarControlPeriod(UUID id, String title, LocalDate startsOn, LocalDate endsOn) {

        public CalendarControlPeriod {
            Objects.requireNonNull(id, "id");
            Objects.requireNonNull(title, "title");
            Objects.requireNonNull(startsOn, "startsOn");
            Objects.requireNonNull(endsOn, "endsOn");
        }
    }

    /** A stored configuration as the column sync sees it. */
    public record SyncedConfig(UUID columnId, UUID gradebookId, int number, CalendarControlPeriod period,
                               boolean detached) {
    }

    /**
     * The sync's read: periods of the group in the semester (any order) and the stored configurations; for the
     * finals (lane 3-1a) the semester's last day, the SEMESTER_FINAL and EXAM columns and the gradebooks with an exam.
     */
    public record SyncState(List<CalendarControlPeriod> periods, List<SyncedConfig> configs, LocalDate semesterEnd,
                            List<FinalColumn> finals, Set<UUID> examGradebooks) {

        public SyncState {
            periods = List.copyOf(periods);
            configs = List.copyOf(configs);
            finals = List.copyOf(finals);
            examGradebooks = Set.copyOf(examGradebooks);
        }
    }

    /** A SEMESTER_FINAL or EXAM column as the sync sees it: where it stands and whether it holds cells. */
    public record FinalColumn(UUID columnId, UUID gradebookId, ColumnKind kind, LocalDate anchorDate,
                              boolean hasEntries) {
    }

    /**
     * A stored configuration.
     *
     * @param periodId the calendar period it came from (kept when detached)
     * @param detached the period is gone or no longer applies to the group: read-only, last bounds kept
     */
    public record StoredConfig(UUID columnId, UUID gradebookId, UUID periodId, int number, String periodTitle,
                               boolean detached, ControlPeriodSettings settings, long version, Instant updatedAt) {
    }
}
