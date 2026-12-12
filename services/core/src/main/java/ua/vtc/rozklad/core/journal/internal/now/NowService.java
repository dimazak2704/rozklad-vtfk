package ua.vtc.rozklad.core.journal.internal.now;

import jakarta.persistence.EntityManager;
import jakarta.persistence.Query;
import jakarta.persistence.Tuple;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.OffsetDateTime;
import java.time.ZonedDateTime;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.TreeSet;
import java.util.UUID;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import ua.vtc.rozklad.contracts.LessonKind;
import ua.vtc.rozklad.core.catalog.DisciplineRef;
import ua.vtc.rozklad.core.catalog.GroupRef;
import ua.vtc.rozklad.core.catalog.TeacherRef;
import ua.vtc.rozklad.core.catalog.UkrainianOrder;
import ua.vtc.rozklad.core.contingent.StudentRef;
import ua.vtc.rozklad.core.identity.CurrentUserService;
import ua.vtc.rozklad.core.journal.GradebookRole;
import ua.vtc.rozklad.core.journal.internal.DictionaryDtos.MarkDto;
import ua.vtc.rozklad.core.journal.internal.GradebookDtos.GradebookEntryDto;
import ua.vtc.rozklad.core.journal.internal.GradebookDtos.StudentNameDto;
import ua.vtc.rozklad.core.journal.internal.JournalProperties;
import ua.vtc.rozklad.core.journal.internal.MarkService;
import ua.vtc.rozklad.core.journal.internal.now.NowDtos.JournalNowDto;
import ua.vtc.rozklad.core.journal.internal.now.NowDtos.JournalTodayDto;
import ua.vtc.rozklad.core.journal.internal.now.NowDtos.NowLessonDto;
import ua.vtc.rozklad.core.journal.internal.now.NowDtos.NowPairDto;
import ua.vtc.rozklad.core.journal.internal.now.NowDtos.NowState;
import ua.vtc.rozklad.core.journal.internal.now.NowDtos.NowStudentDto;
import ua.vtc.rozklad.core.journal.internal.now.NowDtos.PairState;
import ua.vtc.rozklad.core.journal.internal.now.NowDtos.TodayPairDto;
import ua.vtc.rozklad.core.journal.internal.now.PairClock.Slot;
import ua.vtc.rozklad.core.settings.SettingsService;
import ua.vtc.rozklad.core.shared.error.NotFoundException;
import ua.vtc.rozklad.core.shared.time.TimeConfig;

/**
 * The phone roll call's reads (ROADMAP 1-2a, J-05; design §11.8): the caller's pairs are the ACTIVE LESSON columns
 * the caller teaches, as the scheduled teacher (OWNER) or through a change (SUBSTITUTE, while its access lasts).
 * Columns of one (date, pair) form one pair, so a stream of several groups or several subgroups taught together give
 * one merged roster. A read costs a fixed number of statements whatever the roster: the caller's teacher, the
 * default bell profile, the slots with their bell times, the roster with its cells, and the caller's marks.
 */
@Service
@Transactional(readOnly = true)
public class NowService {

    /** How far {@code now} looks for the next pair when today has none left (a holiday week included). */
    static final int LOOKAHEAD_DAYS = 14;

    /** An id that matches nothing, so a native query never binds a null uuid. */
    private static final UUID NOBODY = new UUID(0, 0);

    /**
     * The caller's ACTIVE LESSON columns with the slot's bell time, the group, the discipline, the gradebook's
     * revision, the topic and the cell count; {@code %2$s} narrows the slots (a date range or one slot).
     * {@code owner} and {@code own_subgroup} follow {@code JournalAccess} and {@code CellRules} (D-F2): the caller
     * owns the gradebook through the load or a scheduled pair, and an owner of some subgroups writes only theirs.
     */
    private static final String SLOTS = """
            SELECT c.id AS column_id, c.gradebook_id AS gradebook_id, c.slot_date AS day, c.slot_pair AS pair,
                   c.subgroup_number AS subgroup, c.lesson_kind AS lesson_kind, c.online AS online,
                   c.version AS column_version, g.revision AS revision,
                   sg.id AS group_id, sg.code AS group_code, sg.course AS group_course,
                   d.id AS discipline_id, d.short_name AS discipline_short, d.name AS discipline_name,
                   d.color AS discipline_color, b.starts_at AS starts_at, b.ends_at AS ends_at, l.topic AS topic,
                   (SELECT count(*) FROM journal_entry e WHERE e.column_id = c.id) AS entries,
                   c.change_id IS NOT NULL AS from_change,
                   EXISTS (SELECT 1 FROM (%1$s) o WHERE o.n IS NOT NULL) AS owner,
                   (c.subgroup_number = 0 OR coalesce(
                        (SELECT bool_or(o.n IN (0, c.subgroup_number)) FROM (%1$s) o), true)) AS own_subgroup
            FROM journal_column c
                     JOIN gradebook g ON g.id = c.gradebook_id
                     JOIN semester s ON s.id = g.semester_id
                     JOIN student_group sg ON sg.id = g.group_id
                     JOIN discipline d ON d.id = g.discipline_id
                     LEFT JOIN bell_slot b ON b.profile_id = coalesce(s.bell_profile_id, :defaultProfile)
                         AND b.weekday = extract(isodow FROM c.slot_date) AND b.pair_number = c.slot_pair
                     LEFT JOIN lesson_log l ON l.column_id = c.id
            WHERE c.teacher_id = :teacherId AND c.kind = 'LESSON' AND c.state = 'ACTIVE' AND %2$s
            ORDER BY c.slot_date, c.slot_pair, sg.code, c.subgroup_number, c.id
            """;

    /**
     * The subgroups the caller teaches in gradebook {@code g} as an owner (0 = the whole group), as
     * {@code JournalAccess} reads them: its load items, and its scheduled (not substitute) ACTIVE LESSON columns.
     * Any row makes the caller an OWNER of the gradebook.
     */
    private static final String OWN_SUBGROUPS = """
            SELECT lt.subgroup_number AS n FROM load_item li JOIN load_item_teacher lt ON lt.load_item_id = li.id
            WHERE li.semester_id = g.semester_id AND li.group_id = g.group_id AND li.discipline_id = g.discipline_id
              AND lt.teacher_id = :teacherId
            UNION ALL
            SELECT x.subgroup_number FROM journal_column x
            WHERE x.gradebook_id = g.id AND x.kind = 'LESSON' AND x.state = 'ACTIVE' AND x.change_id IS NULL
              AND x.teacher_id = :teacherId""";

    private static final String IN_RANGE = "c.slot_date BETWEEN :from AND :to";

    /** The slot of one of the caller's columns (any state of that column: the slot is what counts). */
    private static final String SLOT_OF_COLUMN = """
            (c.slot_date, c.slot_pair) = (SELECT x.slot_date, x.slot_pair FROM journal_column x
                                          WHERE x.id = :columnId AND x.kind = 'LESSON'
                                            AND x.teacher_id = :teacherId)""";

    /**
     * Every student of the columns' gradebooks over the semester (the gradebook's roster, for the positions) with a
     * flag whether they are in the group on the column's date, their subgroup of the discipline on that date (the
     * discipline's own assignment wins over the default one) and their cell.
     */
    private static final String ROSTER = """
            SELECT c.id AS column_id, st.id AS student_id, st.last_name AS last_name, st.first_name AS first_name,
                   st.middle_name AS middle_name,
                   EXISTS (SELECT 1 FROM student_membership d
                           WHERE d.student_id = st.id AND d.group_id = g.group_id AND d.valid_from <= c.slot_date
                             AND (d.valid_to IS NULL OR d.valid_to >= c.slot_date)) AS on_date,
                   sub.n AS subgroup,
                   e.id AS entry_id, e.grade AS grade, e.mark_id AS mark_id, e.comment AS comment,
                   e.label_id AS label_id, e.override_reason AS override_reason, e.comment_public AS comment_public,
                   e.version AS entry_version,
                   e.updated_at AS updated_at, e.updated_by AS updated_by, coalesce(k.absence, false) AS absent
            FROM journal_column c
                     JOIN gradebook g ON g.id = c.gradebook_id
                     JOIN semester s ON s.id = g.semester_id
                     JOIN LATERAL (
                         SELECT DISTINCT m.student_id FROM student_membership m
                         WHERE m.group_id = g.group_id AND m.valid_from <= s.ends_on
                           AND (m.valid_to IS NULL OR m.valid_to >= s.starts_on)) mem ON true
                     JOIN student st ON st.id = mem.student_id
                     LEFT JOIN LATERAL (
                         SELECT x.subgroup_number AS n FROM student_subgroup x
                         WHERE x.student_id = st.id AND x.semester_id = g.semester_id AND x.group_id = g.group_id
                           AND (x.discipline_id = g.discipline_id OR x.discipline_id IS NULL)
                           AND x.valid_from <= c.slot_date AND (x.valid_to IS NULL OR x.valid_to >= c.slot_date)
                         ORDER BY (x.discipline_id IS NULL), x.valid_from DESC
                         LIMIT 1) sub ON true
                     LEFT JOIN journal_entry e ON e.column_id = c.id AND e.student_id = st.id
                     LEFT JOIN journal_mark k ON k.id = e.mark_id
            WHERE c.id IN (:columnIds)
            """;

    private final EntityManager entityManager;
    private final CurrentUserService currentUser;
    private final SettingsService settings;
    private final MarkService marks;
    private final JournalProperties properties;
    private final Clock clock;

    NowService(EntityManager entityManager, CurrentUserService currentUser, SettingsService settings,
               MarkService marks, JournalProperties properties, Clock clock) {
        this.entityManager = entityManager;
        this.currentUser = currentUser;
        this.settings = settings;
        this.marks = marks;
        this.properties = properties;
        this.clock = clock;
    }

    /**
     * {@code GET /api/me/journal/now[?columnId]}: the current pair, otherwise the next one within
     * {@value #LOOKAHEAD_DAYS} days; with {@code columnId} the pair of that column of the caller (a reminder's link,
     * an earlier pair of today). An account without a teacher has no pairs.
     *
     * @throws NotFoundException when {@code columnId} is not a pair the caller teaches (or a substitute's pair
     *                           whose access has ended): another teacher's column is never revealed
     */
    public JournalNowDto now(UUID columnId) {
        Moment moment = moment();
        Optional<UUID> teacher = currentUser.currentTeacher().map(TeacherRef::id);
        if (teacher.isEmpty()) {
            if (columnId != null) {
                throw NotFoundException.of("Пара", columnId);
            }
            return new JournalNowDto(NowState.NONE, moment.instant(), moment.date(), null);
        }
        UUID teacherId = teacher.get();
        List<SlotRow> rows = columnId == null
                ? slots(teacherId, IN_RANGE, Map.of("from", moment.date(),
                        "to", moment.date().plusDays(LOOKAHEAD_DAYS)), moment)
                : slots(teacherId, SLOT_OF_COLUMN, Map.of("columnId", columnId), moment);
        List<PairRows> pairs = group(rows);
        List<PairState> states = PairClock.states(pairs.stream().map(PairRows::slot).toList(), moment.date(),
                moment.time());
        Optional<Integer> chosen = columnId == null ? PairClock.pick(states)
                : pairs.isEmpty() ? Optional.empty() : Optional.of(0);
        if (chosen.isEmpty()) {
            if (columnId != null) {
                throw NotFoundException.of("Пара", columnId);
            }
            return new JournalNowDto(NowState.NONE, moment.instant(), moment.date(), null);
        }
        PairRows pair = pairs.get(chosen.get());
        PairState state = states.get(chosen.get());
        List<NowLessonDto> lessons = lessons(pair, moment);
        List<NowStudentDto> students = roster(pair.columns()).students();
        List<MarkDto> markDtos = marksFor(teacherId, students);
        NowState nowState = PairClock.started(pair.slot(), moment.date(), moment.time()) ? NowState.CURRENT
                : NowState.NEXT;
        SlotRow first = pair.columns().getFirst();
        NowPairDto dto = new NowPairDto(pair.slot().date(), pair.slot().pair(), pair.slot().startsAt(),
                pair.slot().endsAt(), state, first.discipline(), first.lessonKind(), lessons, students, markDtos);
        return new JournalNowDto(nowState, moment.instant(), moment.date(), dto);
    }

    /**
     * {@code GET /api/me/journal/today}: every pair of the caller today with its roster counts; none for an account
     * without a teacher. The rosters of all the pairs are read with one statement.
     */
    public JournalTodayDto today() {
        Moment moment = moment();
        Optional<UUID> teacher = currentUser.currentTeacher().map(TeacherRef::id);
        if (teacher.isEmpty()) {
            return new JournalTodayDto(moment.instant(), moment.date(), List.of());
        }
        List<SlotRow> rows = slots(teacher.get(), IN_RANGE, Map.of("from", moment.date(), "to", moment.date()),
                moment);
        List<PairRows> pairs = group(rows);
        List<PairState> states = PairClock.states(pairs.stream().map(PairRows::slot).toList(), moment.date(),
                moment.time());
        Roster all = roster(rows);
        List<TodayPairDto> out = new ArrayList<>(pairs.size());
        for (int i = 0; i < pairs.size(); i++) {
            PairRows pair = pairs.get(i);
            List<NowLessonDto> lessons = lessons(pair, moment);
            Set<UUID> columns = new HashSet<>();
            pair.columns().forEach(row -> columns.add(row.columnId()));
            List<NowStudentDto> students = all.students().stream()
                    .filter(student -> columns.contains(student.columnId())).toList();
            int absent = (int) students.stream().filter(student -> student.entry() != null
                    && all.absentEntries().contains(student.entry().id())).count();
            boolean taken = lessons.stream().allMatch(lesson -> lesson.entryCount() > 0);
            SlotRow first = pair.columns().getFirst();
            out.add(new TodayPairDto(pair.slot().date(), pair.slot().pair(), pair.slot().startsAt(),
                    pair.slot().endsAt(), states.get(i), first.discipline(), first.lessonKind(), lessons,
                    students.size(), absent, taken));
        }
        return new JournalTodayDto(moment.instant(), moment.date(), out);
    }

    /** The caller's marks, then the other teachers' marks the roster's cells hold (flagged foreign). */
    private List<MarkDto> marksFor(UUID teacherId, List<NowStudentDto> students) {
        List<MarkDto> visible = marks.visibleTo(teacherId);
        Set<UUID> known = new HashSet<>();
        visible.forEach(mark -> known.add(mark.id()));
        Set<UUID> foreign = new LinkedHashSet<>();
        for (NowStudentDto student : students) {
            UUID markId = student.entry() == null ? null : student.entry().markId();
            if (markId != null && !known.contains(markId)) {
                foreign.add(markId);
            }
        }
        if (foreign.isEmpty()) {
            return visible;
        }
        List<MarkDto> all = new ArrayList<>(visible);
        all.addAll(marks.foreign(foreign));
        return all;
    }

    private Moment moment() {
        Instant instant = clock.instant();
        ZonedDateTime kyiv = instant.atZone(TimeConfig.KYIV);
        LocalDate today = kyiv.toLocalDate();
        return new Moment(instant, today, kyiv.toLocalTime(), today.minusDays(properties.substituteAccessDays()));
    }

    /** The caller's columns of the filter; a substitute's pair whose access has ended is left out. */
    private List<SlotRow> slots(UUID teacherId, String filter, Map<String, Object> parameters, Moment moment) {
        Query query = entityManager.createNativeQuery(SLOTS.formatted(OWN_SUBGROUPS, filter), Tuple.class)
                .setParameter("teacherId", teacherId)
                .setParameter("defaultProfile", settings.activeBellProfileId().orElse(NOBODY));
        parameters.forEach(query::setParameter);
        @SuppressWarnings("unchecked")
        List<Tuple> tuples = query.getResultList();
        List<SlotRow> rows = new ArrayList<>(tuples.size());
        for (Tuple row : tuples) {
            SlotRow slot = SlotRow.of(row);
            if (slot.role() == GradebookRole.OWNER || !slot.slot().date().isBefore(moment.substituteSince())) {
                rows.add(slot);
            }
        }
        return rows;
    }

    /** Rows come sorted by date and pair: consecutive rows of one slot are one pair. */
    private static List<PairRows> group(List<SlotRow> rows) {
        Map<String, List<SlotRow>> bySlot = new LinkedHashMap<>();
        for (SlotRow row : rows) {
            bySlot.computeIfAbsent(row.slot().date() + "#" + row.slot().pair(), key -> new ArrayList<>()).add(row);
        }
        return bySlot.values().stream().map(columns -> new PairRows(slotOf(columns), List.copyOf(columns)))
                .toList();
    }

    /** The slot's bell time: the first column's that has one (streams share the profile in practice). */
    private static Slot slotOf(List<SlotRow> columns) {
        return columns.stream().map(SlotRow::slot).filter(slot -> slot.startsAt() != null).findFirst()
                .orElse(columns.getFirst().slot());
    }

    private static List<NowLessonDto> lessons(PairRows pair, Moment moment) {
        return pair.columns().stream().map(row -> {
            String reason = PairClock.readOnlyReason(row.role(), row.fromChange(), row.ownSubgroup(), row.slot(),
                    moment.date(), moment.time(), moment.substituteSince());
            return new NowLessonDto(row.gradebookId(), row.columnId(), row.group(), row.discipline(),
                    row.subgroup(), row.role(), row.lessonKind(), row.online(), row.topic(), reason == null, reason,
                    row.revision(), row.columnVersion(), row.entries());
        }).toList();
    }

    /**
     * The merged roster of the columns: the students in the group on the column's date and, for a subgroup column,
     * in that subgroup; by group code, then the position in the gradebook (its whole semester roster, as the grid
     * numbers it). A student in two columns of one gradebook (overlapping subgroup assignments) is listed once, in
     * the first column.
     */
    private Roster roster(List<SlotRow> columns) {
        if (columns.isEmpty()) {
            return new Roster(List.of(), Set.of());
        }
        Map<UUID, SlotRow> byColumn = new LinkedHashMap<>();
        columns.forEach(row -> byColumn.put(row.columnId(), row));
        @SuppressWarnings("unchecked")
        List<Tuple> tuples = entityManager.createNativeQuery(ROSTER, Tuple.class)
                .setParameter("columnIds", List.copyOf(byColumn.keySet()))
                .getResultList();
        Map<UUID, Set<StudentRef>> gradebookRosters = new LinkedHashMap<>();
        List<RosterRow> listed = new ArrayList<>();
        Set<UUID> absent = new HashSet<>();
        for (Tuple row : tuples) {
            SlotRow column = byColumn.get(uuid(row.get("column_id")));
            StudentRef student = new StudentRef(uuid(row.get("student_id")), text(row.get("last_name")),
                    text(row.get("first_name")), text(row.get("middle_name")));
            gradebookRosters.computeIfAbsent(column.gradebookId(), id -> new TreeSet<>(
                    StudentRef.ROSTER_ORDER)).add(student);
            Integer subgroup = row.get("subgroup") == null ? null : ((Number) row.get("subgroup")).intValue();
            boolean inColumn = Boolean.TRUE.equals(row.get("on_date"))
                    && (column.subgroup() == 0 || Integer.valueOf(column.subgroup()).equals(subgroup));
            if (!inColumn) {
                continue;
            }
            UUID entryId = uuid(row.get("entry_id"));
            GradebookEntryDto entry = entryId == null ? null : new GradebookEntryDto(entryId, column.columnId(),
                    student.id(), row.get("grade") == null ? null : ((Number) row.get("grade")).intValue(),
                    uuid(row.get("mark_id")), text(row.get("comment")), uuid(row.get("label_id")),
                    text(row.get("override_reason")), ((Number) row.get("entry_version")).longValue(),
                    instant(row.get("updated_at")), text(row.get("updated_by")),
                    Boolean.TRUE.equals(row.get("comment_public")));
            if (entry != null && Boolean.TRUE.equals(row.get("absent"))) {
                absent.add(entryId);
            }
            listed.add(new RosterRow(column, student, subgroup, entry));
        }
        Map<UUID, Map<UUID, Integer>> positions = new LinkedHashMap<>();
        gradebookRosters.forEach((gradebookId, roster) -> {
            Map<UUID, Integer> numbers = new LinkedHashMap<>();
            roster.forEach(student -> numbers.put(student.id(), numbers.size() + 1));
            positions.put(gradebookId, numbers);
        });
        List<UUID> columnOrder = List.copyOf(byColumn.keySet());
        listed.sort(Comparator.comparing((RosterRow row) -> row.column().group().code(), UkrainianOrder.NATURAL)
                .thenComparingInt(row -> positions.get(row.column().gradebookId()).get(row.student().id()))
                .thenComparingInt(row -> columnOrder.indexOf(row.column().columnId())));
        Set<String> seen = new HashSet<>();
        List<NowStudentDto> students = new ArrayList<>(listed.size());
        for (RosterRow row : listed) {
            SlotRow column = row.column();
            if (!seen.add(column.gradebookId() + "|" + column.slot().pair() + "|" + column.slot().date() + "|"
                    + row.student().id())) {
                continue;
            }
            StudentRef ref = row.student();
            students.add(new NowStudentDto(new StudentNameDto(ref.id(), ref.lastName(), ref.firstName(),
                    ref.middleName(), ref.fullName(), ref.shortName()), column.gradebookId(), column.columnId(),
                    column.group(), row.subgroup(), positions.get(column.gradebookId()).get(ref.id()),
                    row.entry()));
        }
        return new Roster(List.copyOf(students), Set.copyOf(absent));
    }

    private static UUID uuid(Object value) {
        if (value == null) {
            return null;
        }
        return value instanceof UUID id ? id : UUID.fromString(value.toString());
    }

    private static String text(Object value) {
        return value == null ? null : value.toString();
    }

    private static LocalDate date(Object value) {
        return switch (value) {
            case null -> null;
            case LocalDate date -> date;
            case java.sql.Date date -> date.toLocalDate();
            default -> LocalDate.parse(value.toString());
        };
    }

    private static LocalTime time(Object value) {
        return switch (value) {
            case null -> null;
            case LocalTime time -> time;
            case java.sql.Time time -> time.toLocalTime();
            default -> LocalTime.parse(value.toString());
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

    /** The request time in Kyiv and the oldest pair date a substitute still writes. */
    private record Moment(Instant instant, LocalDate date, LocalTime time, LocalDate substituteSince) {
    }

    /** One of the caller's columns. */
    private record SlotRow(UUID columnId, UUID gradebookId, Slot slot, int subgroup, LessonKind lessonKind,
                           boolean online, long columnVersion, long revision, GroupRef group,
                           DisciplineRef discipline, String topic, int entries, boolean fromChange,
                           GradebookRole role, boolean ownSubgroup) {

        static SlotRow of(Tuple row) {
            return new SlotRow(uuid(row.get("column_id")), uuid(row.get("gradebook_id")),
                    new Slot(date(row.get("day")), ((Number) row.get("pair")).intValue(),
                            time(row.get("starts_at")), time(row.get("ends_at"))),
                    ((Number) row.get("subgroup")).intValue(), LessonKind.valueOf(text(row.get("lesson_kind"))),
                    Boolean.TRUE.equals(row.get("online")), ((Number) row.get("column_version")).longValue(),
                    ((Number) row.get("revision")).longValue(),
                    new GroupRef(uuid(row.get("group_id")), text(row.get("group_code")),
                            ((Number) row.get("group_course")).intValue()),
                    new DisciplineRef(uuid(row.get("discipline_id")), text(row.get("discipline_short")),
                            text(row.get("discipline_name")), text(row.get("discipline_color"))),
                    text(row.get("topic")), ((Number) row.get("entries")).intValue(),
                    Boolean.TRUE.equals(row.get("from_change")),
                    Boolean.TRUE.equals(row.get("owner")) ? GradebookRole.OWNER : GradebookRole.SUBSTITUTE,
                    Boolean.TRUE.equals(row.get("own_subgroup")));
        }
    }

    /** The caller's columns of one slot. */
    private record PairRows(Slot slot, List<SlotRow> columns) {
    }

    private record RosterRow(SlotRow column, StudentRef student, Integer subgroup, GradebookEntryDto entry) {
    }

    /** The listed students and the ids of their cells that hold an absence mark. */
    private record Roster(List<NowStudentDto> students, Set<UUID> absentEntries) {
    }
}
