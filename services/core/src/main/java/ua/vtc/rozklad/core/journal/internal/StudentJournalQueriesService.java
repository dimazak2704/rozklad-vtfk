package ua.vtc.rozklad.core.journal.internal;

import static ua.vtc.rozklad.core.journal.internal.NativeValues.bool;
import static ua.vtc.rozklad.core.journal.internal.NativeValues.date;
import static ua.vtc.rozklad.core.journal.internal.NativeValues.instant;
import static ua.vtc.rozklad.core.journal.internal.NativeValues.number;
import static ua.vtc.rozklad.core.journal.internal.NativeValues.text;
import static ua.vtc.rozklad.core.journal.internal.NativeValues.uuid;

import jakarta.persistence.EntityManager;
import jakarta.persistence.Query;
import jakarta.persistence.Tuple;
import java.math.BigDecimal;
import java.time.Clock;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Collection;
import java.util.EnumSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.OptionalInt;
import java.util.Set;
import java.util.UUID;
import java.util.function.Predicate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import ua.vtc.rozklad.contracts.LessonKind;
import ua.vtc.rozklad.core.contingent.SubgroupSpan;
import ua.vtc.rozklad.core.contingent.Subgroups;
import ua.vtc.rozklad.core.journal.ColumnKind;
import ua.vtc.rozklad.core.journal.ColumnState;
import ua.vtc.rozklad.core.journal.GradeAverages;
import ua.vtc.rozklad.core.journal.GradeScale;
import ua.vtc.rozklad.core.journal.GradebookRef;
import ua.vtc.rozklad.core.journal.JournalQueries;
import ua.vtc.rozklad.core.journal.LabelTarget;
import ua.vtc.rozklad.core.journal.MarkAverageMode;
import ua.vtc.rozklad.core.journal.StudentAbsence;
import ua.vtc.rozklad.core.journal.StudentAttendance;
import ua.vtc.rozklad.core.journal.StudentColumnExplanation;
import ua.vtc.rozklad.core.journal.StudentColumnExplanation.Counting;
import ua.vtc.rozklad.core.journal.StudentControlPeriod;
import ua.vtc.rozklad.core.journal.StudentGradebook;
import ua.vtc.rozklad.core.journal.StudentGradebookEntries;
import ua.vtc.rozklad.core.journal.StudentGradebookEntries.Cell;
import ua.vtc.rozklad.core.journal.StudentGradebookEntries.Column;
import ua.vtc.rozklad.core.journal.StudentGradebookEntries.Label;
import ua.vtc.rozklad.core.journal.StudentGradebookEntries.Mark;
import ua.vtc.rozklad.core.journal.StudentGradebookEntries.StudentLabel;
import ua.vtc.rozklad.core.journal.StudentJournalQueries;
import ua.vtc.rozklad.core.journal.internal.GradebookAccess.EffectiveScale;
import ua.vtc.rozklad.core.journal.internal.StudentColumnRow.KpConfig;
import ua.vtc.rozklad.core.journal.internal.StudentColumnRow.Meta;
import ua.vtc.rozklad.core.journal.internal.controlperiod.ControlPeriodSettings;
import ua.vtc.rozklad.core.journal.internal.controlperiod.Rounding;
import ua.vtc.rozklad.core.journal.internal.controlperiod.SourceMode;
import ua.vtc.rozklad.core.shared.time.TimeConfig;

/**
 * {@link StudentJournalQueries} on PostgreSQL. SQL narrows to the student, the gradebook (or the semester); the
 * membership spans, the subgroup on each column's date, the shown states and the dates up to today are applied in
 * memory from the student's own rows, the same rules as {@link CellRules#inColumn}. Visibility flags are applied in
 * SQL (a hidden label is never joined) and in the mapping (a hidden comment is never copied). Control period (КП)
 * values are computed from the student's own cells in every column (hidden and future ones included, as the grid
 * does) by {@link StudentControlPeriodView}; the configuration of a КП is joined to its column.
 */
@Service
@Transactional(readOnly = true)
class StudentJournalQueriesService implements StudentJournalQueries {

    private static final String SCALES = """
            g.grade_scale AS own_scale,
            (SELECT ds.grade_scale FROM discipline_grade_scale ds WHERE ds.discipline_id = g.discipline_id)
                AS discipline_scale,
            (SELECT js.default_grade_scale FROM journal_setting js) AS college_scale""";

    /**
     * One row per membership span of the student in a gradebook's group that overlaps the semester, each with the
     * student's subgroup assignments of the semester ({@code group|discipline|number|from|to}, comma-separated; the
     * same on every row).
     */
    private static final String SPANS = """
            SELECT g.id AS id, g.semester_id AS semester_id, g.group_id AS group_id,
                   g.discipline_id AS discipline_id, g.revision AS revision, %s,
                   greatest(sm.valid_from, s.starts_on) AS member_from,
                   least(coalesce(sm.valid_to, s.ends_on), s.ends_on) AS member_to,
                   (SELECT string_agg(ss.group_id::text || '|' || coalesce(ss.discipline_id::text, '') || '|'
                                      || ss.subgroup_number || '|' || to_char(ss.valid_from, 'YYYY-MM-DD') || '|'
                                      || coalesce(to_char(ss.valid_to, 'YYYY-MM-DD'), ''), ',')
                    FROM student_subgroup ss
                    WHERE ss.student_id = :studentId AND ss.semester_id = g.semester_id) AS subgroups
            FROM gradebook g
                     JOIN semester s ON s.id = g.semester_id
                     JOIN student_membership sm ON sm.group_id = g.group_id AND sm.student_id = :studentId
            WHERE %s AND sm.valid_from <= s.ends_on AND (sm.valid_to IS NULL OR sm.valid_to >= s.starts_on)
            ORDER BY g.discipline_id, g.id, sm.valid_from
            """;

    /** The configuration of a КП column ({@code cfg}), {@code NULL}s for other columns. */
    private static final String CONFIG = """
            cfg.number AS cfg_number, cfg.starts_on AS cfg_starts_on, cfg.ends_on AS cfg_ends_on,
            cfg.detached AS cfg_detached, cfg.source_mode AS cfg_mode,
            array_to_string(cfg.include_kinds, ',') AS cfg_kinds, cfg.rounding AS cfg_rounding,
            cfg.decimals AS cfg_decimals, cfg.min_grades AS cfg_min_grades,
            CASE WHEN cfg.column_id IS NOT NULL THEN
                (SELECT string_agg(src.source_column_id::text || ':' || src.included::text, ',')
                 FROM control_period_source src WHERE src.column_id = cfg.column_id) END AS cfg_marked""";

    /**
     * The columns of the student's gradebooks in the semester that hold a cell of the student, and every КП column
     * of them (a computed КП has no cell), for the summaries.
     */
    private static final String SEMESTER_COLUMNS = """
            SELECT c.id AS id, c.gradebook_id AS gradebook_id, c.kind AS kind, c.state AS state,
                   coalesce(c.slot_date, c.anchor_date) AS day, c.position AS position,
                   c.subgroup_number AS subgroup, c.counts_in_average AS counts,
                   e.id IS NOT NULL AS has_cell, e.grade AS grade, e.mark_id AS mark_id,
                   e.override_reason AS override_reason, m.average_mode AS average_mode,
                   m.numeric_value AS numeric_value, %s
            FROM journal_column c
                     JOIN gradebook g ON g.id = c.gradebook_id
                     LEFT JOIN journal_entry e ON e.column_id = c.id AND e.student_id = :studentId
                     LEFT JOIN journal_mark m ON m.id = e.mark_id
                     LEFT JOIN control_period_config cfg ON cfg.column_id = c.id
            WHERE g.semester_id = :semesterId
              AND g.group_id IN (SELECT sm.group_id FROM student_membership sm WHERE sm.student_id = :studentId)
              AND (e.id IS NOT NULL OR c.kind = 'CONTROL_PERIOD')
            ORDER BY c.gradebook_id, day, c.position, c.subgroup_number, c.id
            """.formatted(CONFIG);

    /**
     * Every column of the gradebook with the student's own cell, its mark, the visible labels of the cell and the
     * column, the pair's topic and a КП's configuration. Hidden labels are not joined at all.
     */
    private static final String COLUMNS = """
            SELECT c.id AS id, c.gradebook_id AS gradebook_id, c.kind AS kind, c.state AS state,
                   coalesce(c.slot_date, c.anchor_date) AS day,
                   c.slot_pair AS pair, c.subgroup_number AS subgroup, c.lesson_kind AS lesson_kind,
                   c.title AS title, c.short_title AS short_title, c.position AS position,
                   c.counts_in_average AS counts, ll.topic AS topic,
                   cl.id AS column_label_id, cl.target AS column_label_target, cl.name AS column_label_name,
                   cl.meaning AS column_label_meaning, cl.color_token AS column_label_color,
                   e.id IS NOT NULL AS has_cell, e.grade AS grade, e.mark_id AS mark_id, e.comment AS comment,
                   e.comment_public AS comment_public, e.updated_at AS updated_at,
                   e.override_reason AS override_reason,
                   m.code AS mark_code, m.meaning AS mark_meaning, m.absence AS mark_absence,
                   m.excused AS mark_excused, m.average_mode AS average_mode, m.numeric_value AS numeric_value,
                   m.color_token AS mark_color,
                   el.id AS cell_label_id, el.target AS cell_label_target, el.name AS cell_label_name,
                   el.meaning AS cell_label_meaning, el.color_token AS cell_label_color, %s
            FROM journal_column c
                     LEFT JOIN lesson_log ll ON ll.column_id = c.id
                     LEFT JOIN journal_label cl ON cl.id = c.label_id AND cl.visible_to_student
                     LEFT JOIN journal_entry e ON e.column_id = c.id AND e.student_id = :studentId
                     LEFT JOIN journal_mark m ON m.id = e.mark_id
                     LEFT JOIN journal_label el ON el.id = e.label_id AND el.visible_to_student
                     LEFT JOIN control_period_config cfg ON cfg.column_id = c.id
            WHERE c.gradebook_id = :gradebookId
            ORDER BY day, c.position, c.subgroup_number, c.id
            """.formatted(CONFIG);

    private static final String STUDENT_LABELS = """
            SELECT l.id AS id, l.target AS target, l.name AS name, l.meaning AS meaning, l.color_token AS color,
                   sl.valid_from AS valid_from, sl.valid_to AS valid_to
            FROM journal_student_label sl JOIN journal_label l ON l.id = sl.label_id
            WHERE sl.student_id = :studentId AND sl.group_id = :groupId
              AND (sl.gradebook_id IS NULL OR sl.gradebook_id = :gradebookId)
              AND l.visible_to_student AND sl.valid_from <= :today
            ORDER BY sl.valid_from, l.id
            """;

    private static final String SEMESTER = "SELECT s.starts_on AS starts_on, s.ends_on AS ends_on FROM semester s "
            + "WHERE s.id = :semesterId";

    private static final String GROUPS = """
            SELECT sm.group_id AS group_id
            FROM student_membership sm
            WHERE sm.student_id = :studentId AND sm.valid_from <= :to AND (sm.valid_to IS NULL OR sm.valid_to >= :from)
            ORDER BY sm.valid_from DESC, sm.group_id
            """;

    private final EntityManager entityManager;
    private final JournalQueries journalQueries;
    private final Clock clock;

    StudentJournalQueriesService(EntityManager entityManager, JournalQueries journalQueries, Clock clock) {
        this.entityManager = entityManager;
        this.journalQueries = journalQueries;
        this.clock = clock;
    }

    /** {@inheritDoc} Two statements: the spans with the subgroups, the columns with the student's cells. */
    @Override
    public List<StudentGradebook> studentGradebooks(UUID studentId, UUID semesterId) {
        Objects.requireNonNull(studentId, "studentId");
        Objects.requireNonNull(semesterId, "semesterId");
        Memberships memberships = memberships(studentId, rows(entityManager.createNativeQuery(
                        SPANS.formatted(SCALES, "g.semester_id = :semesterId"), Tuple.class)
                .setParameter("studentId", studentId)
                .setParameter("semesterId", semesterId)));
        if (memberships.byGradebook().isEmpty()) {
            return List.of();
        }
        Map<UUID, List<StudentColumnRow>> byGradebook = new LinkedHashMap<>();
        for (Tuple row : rows(entityManager.createNativeQuery(SEMESTER_COLUMNS, Tuple.class)
                .setParameter("studentId", studentId)
                .setParameter("semesterId", semesterId))) {
            StudentColumnRow column = columnRow(row, Meta.NONE);
            byGradebook.computeIfAbsent(column.gradebookId(), id -> new ArrayList<>()).add(column);
        }
        LocalDate today = today();
        List<StudentGradebook> result = new ArrayList<>(memberships.byGradebook().size());
        for (Membership membership : memberships.byGradebook().values()) {
            GradebookRef gradebook = membership.gradebook();
            List<StudentColumnRow> rows = byGradebook.getOrDefault(gradebook.id(), List.of());
            Predicate<StudentColumnRow> visible = visible(membership, memberships.subgroups(), today);
            Summary summary = summarize(rows, visible, gradebook.gradeScale());
            result.add(new StudentGradebook(gradebook, membership.from(), membership.to(), summary.averages().average(),
                    summary.averages().gradedCount(), summary.averages().lastControlPeriod(),
                    summary.averages().twos(), summary.averages().notCertified(), summary.controlPeriods()));
        }
        return result;
    }

    /** {@inheritDoc} Three statements: the spans with the subgroups, the columns, the student labels. */
    @Override
    public Optional<StudentGradebookEntries> studentEntries(UUID studentId, UUID gradebookId) {
        Objects.requireNonNull(studentId, "studentId");
        Objects.requireNonNull(gradebookId, "gradebookId");
        Optional<GradebookView> found = gradebookView(studentId, gradebookId);
        if (found.isEmpty()) {
            return Optional.empty();
        }
        GradebookView view = found.get();
        GradebookRef gradebook = view.membership().gradebook();
        List<Column> columns = new ArrayList<>();
        List<Cell> cells = new ArrayList<>();
        Map<UUID, Mark> marks = new LinkedHashMap<>();
        Map<UUID, Label> labels = new LinkedHashMap<>();
        for (Tuple row : view.tuples()) {
            if (!view.visible().test(view.rows().get(uuid(row.get("id"))))) {
                continue;
            }
            Column column = column(row);
            columns.add(column);
            Label columnLabel = label(row, "column_label_");
            if (columnLabel != null) {
                labels.putIfAbsent(columnLabel.id(), columnLabel);
            }
            cell(row, column.id()).ifPresent(cell -> {
                cells.add(cell);
                if (cell.markId() != null) {
                    marks.putIfAbsent(cell.markId(), mark(row, cell.markId()));
                }
                Label cellLabel = label(row, "cell_label_");
                if (cellLabel != null) {
                    labels.putIfAbsent(cellLabel.id(), cellLabel);
                }
            });
        }
        List<StudentLabel> studentLabels = new ArrayList<>();
        for (Tuple row : rows(entityManager.createNativeQuery(STUDENT_LABELS, Tuple.class)
                .setParameter("studentId", studentId)
                .setParameter("groupId", gradebook.groupId())
                .setParameter("gradebookId", gradebookId)
                .setParameter("today", view.today()))) {
            Label label = label(row, "");
            labels.putIfAbsent(label.id(), label);
            studentLabels.add(new StudentLabel(label.id(), date(row.get("valid_from")), date(row.get("valid_to"))));
        }
        Summary summary = summarize(view.rows().values(), view.visible(), gradebook.gradeScale());
        return Optional.of(new StudentGradebookEntries(gradebook, columns, cells, List.copyOf(marks.values()),
                List.copyOf(labels.values()), studentLabels, summary.averages(), summary.controlPeriods()));
    }

    @Override
    public List<StudentAbsence> studentAbsences(UUID studentId, UUID semesterId) {
        Objects.requireNonNull(studentId, "studentId");
        Objects.requireNonNull(semesterId, "semesterId");
        List<Tuple> semester = rows(entityManager.createNativeQuery(SEMESTER, Tuple.class)
                .setParameter("semesterId", semesterId));
        if (semester.isEmpty()) {
            return List.of();
        }
        LocalDate from = date(semester.getFirst().get("starts_on"));
        LocalDate end = date(semester.getFirst().get("ends_on"));
        LocalDate today = today();
        LocalDate to = end.isAfter(today) ? today : end;
        return to.isBefore(from) ? List.of() : journalQueries.studentAbsences(studentId, from, to);
    }

    /**
     * {@inheritDoc} The absences, then (only when there are any) the groups: at most two statements, and the hours per
     * pair when a mark has none.
     */
    @Override
    public StudentAttendance studentAttendance(UUID studentId, LocalDate from, LocalDate to) {
        Objects.requireNonNull(studentId, "studentId");
        Objects.requireNonNull(from, "from");
        Objects.requireNonNull(to, "to");
        if (to.isBefore(from)) {
            throw new IllegalArgumentException("The range ends before it starts: " + from + " – " + to);
        }
        List<StudentAbsence> absences = journalQueries.studentAbsences(studentId, from, to);
        if (absences.isEmpty()) {
            return new StudentAttendance(List.of(), List.of());
        }
        // групи потрібні лише для довідок куратора, тож без пропусків їх не читаємо
        Set<UUID> groups = new LinkedHashSet<>();
        for (Tuple row : rows(entityManager.createNativeQuery(GROUPS, Tuple.class)
                .setParameter("studentId", studentId)
                .setParameter("from", from)
                .setParameter("to", to))) {
            groups.add(uuid(row.get("group_id")));
        }
        return new StudentAttendance(List.copyOf(groups), absences);
    }

    /** {@inheritDoc} Two statements: the spans with the subgroups, the columns. */
    @Override
    public Optional<StudentColumnExplanation> explain(UUID studentId, UUID gradebookId, UUID columnId) {
        Objects.requireNonNull(studentId, "studentId");
        Objects.requireNonNull(gradebookId, "gradebookId");
        Objects.requireNonNull(columnId, "columnId");
        Optional<GradebookView> found = gradebookView(studentId, gradebookId);
        if (found.isEmpty()) {
            return Optional.empty();
        }
        GradebookView view = found.get();
        StudentColumnRow target = view.rows().get(columnId);
        if (target == null || !view.visible().test(target)) {
            return Optional.empty();
        }
        Tuple row = view.tuples().stream().filter(tuple -> columnId.equals(uuid(tuple.get("id")))).findFirst()
                .orElseThrow();
        Column column = column(row);
        Cell cell = cell(row, columnId).orElse(null);
        Mark mark = cell == null || cell.markId() == null ? null : mark(row, cell.markId());
        GradebookRef gradebook = view.membership().gradebook();
        if (target.controlPeriod()) {
            StudentControlPeriodView periods = new StudentControlPeriodView(view.rows().values());
            return Optional.of(new StudentColumnExplanation(gradebook, column, cell, mark, Counting.CONTROL_PERIOD,
                    null, periods.breakdown(target, view.visible())));
        }
        BigDecimal value = cell == null ? null : GradeAverages.averageValue(target.asAverageCell()).orElse(null);
        Counting counting;
        if (cell == null) {
            counting = Counting.EMPTY;
        } else if (!target.counts()) {
            counting = Counting.COLUMN_NOT_COUNTED;
        } else if (value != null) {
            counting = Counting.COUNTED;
        } else if (target.grade() == null && target.markMode() == MarkAverageMode.IGNORE) {
            counting = Counting.MARK_IGNORED;
        } else {
            counting = Counting.NO_VALUE;
        }
        return Optional.of(new StudentColumnExplanation(gradebook, column, cell, mark, counting,
                counting == Counting.COUNTED ? value : null, null));
    }

    /** The student's membership in the gradebook's group and every column of it with the student's cell. */
    private Optional<GradebookView> gradebookView(UUID studentId, UUID gradebookId) {
        Memberships memberships = memberships(studentId, rows(entityManager.createNativeQuery(
                        SPANS.formatted(SCALES, "g.id = :gradebookId"), Tuple.class)
                .setParameter("studentId", studentId)
                .setParameter("gradebookId", gradebookId)));
        Membership membership = memberships.byGradebook().get(gradebookId);
        if (membership == null) {
            return Optional.empty();
        }
        LocalDate today = today();
        List<Tuple> tuples = rows(entityManager.createNativeQuery(COLUMNS, Tuple.class)
                .setParameter("studentId", studentId)
                .setParameter("gradebookId", gradebookId));
        Map<UUID, StudentColumnRow> rows = new LinkedHashMap<>();
        for (Tuple tuple : tuples) {
            String lessonKind = text(tuple.get("lesson_kind"));
            Object pair = tuple.get("pair");
            Meta meta = new Meta(pair == null ? null : (int) number(pair),
                    lessonKind == null ? null : LessonKind.valueOf(lessonKind), text(tuple.get("title")),
                    text(tuple.get("short_title")));
            StudentColumnRow row = columnRow(tuple, meta);
            rows.put(row.id(), row);
        }
        return Optional.of(new GradebookView(membership, tuples, rows,
                visible(membership, memberships.subgroups(), today), today));
    }

    /**
     * The row summary and the КП values over what the student sees: shown columns up to today, of their group
     * while they were in it and of their subgroup on the column's date.
     */
    private static Summary summarize(Collection<StudentColumnRow> rows, Predicate<StudentColumnRow> visible,
                                     GradeScale scale) {
        StudentControlPeriodView periods = new StudentControlPeriodView(rows);
        List<GradeAverages.Cell> cells = new ArrayList<>();
        List<StudentControlPeriod> controlPeriods = new ArrayList<>();
        for (StudentColumnRow row : rows) {
            if (!visible.test(row)) {
                continue;
            }
            GradeAverages.Cell cell = row.asAverageCell();
            if (cell != null) {
                cells.add(cell);
            }
            if (row.controlPeriod()) {
                controlPeriods.add(periods.value(row));
            }
        }
        controlPeriods.sort(StudentControlPeriodView.ORDER);
        GradeAverages.Summary averages = GradeAverages.summarize(cells, scale);
        return new Summary(new GradeAverages.Summary(averages.average(), averages.gradedCount(),
                StudentControlPeriodView.latestValue(controlPeriods), averages.twos(), averages.notCertified()),
                List.copyOf(controlPeriods));
    }

    private static Predicate<StudentColumnRow> visible(Membership membership, List<SubgroupRow> subgroups,
                                                       LocalDate today) {
        return row -> row.state() != ColumnState.HIDDEN && !row.day().isAfter(today)
                && membership.sees(row.day(), row.subgroup(), subgroups);
    }

    private static StudentColumnRow columnRow(Tuple row, Meta meta) {
        Object grade = row.get("grade");
        String mode = text(row.get("average_mode"));
        return new StudentColumnRow(uuid(row.get("id")), uuid(row.get("gradebook_id")),
                ColumnKind.valueOf(text(row.get("kind"))), ColumnState.valueOf(text(row.get("state"))),
                date(row.get("day")), (int) number(row.get("position")), (int) number(row.get("subgroup")),
                bool(row.get("counts")), bool(row.get("has_cell")), grade == null ? null : (int) number(grade),
                uuid(row.get("mark_id")), mode == null ? null : MarkAverageMode.valueOf(mode),
                decimal(row.get("numeric_value")), text(row.get("override_reason")), config(row), meta);
    }

    /** The КП configuration joined to the row; {@code null} for other columns. */
    private static KpConfig config(Tuple row) {
        if (row.get("cfg_number") == null) {
            return null;
        }
        Map<UUID, Boolean> marked = new LinkedHashMap<>();
        String pairs = text(row.get("cfg_marked"));
        if (pairs != null && !pairs.isBlank()) {
            for (String pair : pairs.split(",")) {
                int colon = pair.indexOf(':');
                marked.put(UUID.fromString(pair.substring(0, colon)), Boolean.parseBoolean(pair.substring(colon + 1)));
            }
        }
        Set<ColumnKind> kinds = EnumSet.noneOf(ColumnKind.class);
        String kindText = text(row.get("cfg_kinds"));
        if (kindText != null && !kindText.isBlank()) {
            for (String kind : kindText.split(",")) {
                kinds.add(ColumnKind.valueOf(kind.strip()));
            }
        }
        ControlPeriodSettings settings = new ControlPeriodSettings(SourceMode.valueOf(text(row.get("cfg_mode"))),
                kinds, Rounding.valueOf(text(row.get("cfg_rounding"))), (int) number(row.get("cfg_decimals")),
                (int) number(row.get("cfg_min_grades")), date(row.get("cfg_starts_on")), date(row.get("cfg_ends_on")),
                marked);
        return new KpConfig((int) number(row.get("cfg_number")), bool(row.get("cfg_detached")), settings);
    }

    private static Column column(Tuple row) {
        String lessonKind = text(row.get("lesson_kind"));
        Object pair = row.get("pair");
        Label columnLabel = label(row, "column_label_");
        return new Column(uuid(row.get("id")), ColumnKind.valueOf(text(row.get("kind"))), date(row.get("day")),
                pair == null ? null : (int) number(pair), (int) number(row.get("subgroup")),
                lessonKind == null ? null : LessonKind.valueOf(lessonKind), text(row.get("title")),
                text(row.get("short_title")), (int) number(row.get("position")), bool(row.get("counts")),
                columnLabel == null ? null : columnLabel.id(), text(row.get("topic")));
    }

    /**
     * The student's cell after the visibility rules: a hidden comment and a hidden label (not joined) are dropped;
     * a cell left with nothing to show is absent.
     */
    private static Optional<Cell> cell(Tuple row, UUID columnId) {
        if (row.get("updated_at") == null) {
            return Optional.empty();
        }
        Object grade = row.get("grade");
        UUID markId = uuid(row.get("mark_id"));
        String comment = bool(row.get("comment_public")) ? text(row.get("comment")) : null;
        UUID labelId = uuid(row.get("cell_label_id"));
        if (grade == null && markId == null && comment == null && labelId == null) {
            return Optional.empty();
        }
        return Optional.of(new Cell(columnId, grade == null ? null : (int) number(grade), markId, comment, labelId,
                instant(row.get("updated_at"))));
    }

    private static Mark mark(Tuple row, UUID markId) {
        String mode = text(row.get("average_mode"));
        return new Mark(markId, text(row.get("mark_code")), text(row.get("mark_meaning")),
                bool(row.get("mark_absence")), bool(row.get("mark_excused")),
                mode == null ? MarkAverageMode.IGNORE : MarkAverageMode.valueOf(mode),
                decimal(row.get("numeric_value")), text(row.get("mark_color")));
    }

    /** A visible label from the columns of {@code prefix}; {@code null} when there is none (or it is hidden). */
    private static Label label(Tuple row, String prefix) {
        UUID id = uuid(row.get(prefix + "id"));
        if (id == null) {
            return null;
        }
        String colorColumn = prefix.isEmpty() ? "color" : prefix + "color";
        return new Label(id, LabelTarget.valueOf(text(row.get(prefix + "target"))), text(row.get(prefix + "name")),
                text(row.get(prefix + "meaning")), text(row.get(colorColumn)));
    }

    /**
     * The spans of each gradebook folded into one membership (a student who left and came back has several) and
     * the student's subgroup assignments of the semester.
     */
    private static Memberships memberships(UUID studentId, List<Tuple> rows) {
        Map<UUID, Membership> memberships = new LinkedHashMap<>();
        for (Tuple row : rows) {
            Span span = new Span(date(row.get("member_from")), date(row.get("member_to")));
            memberships.merge(uuid(row.get("id")), new Membership(gradebook(row), List.of(span)),
                    (kept, next) -> kept.with(span));
        }
        List<SubgroupRow> subgroups = rows.isEmpty() ? List.of()
                : subgroups(studentId, text(rows.getFirst().get("subgroups")));
        return new Memberships(memberships, subgroups);
    }

    /** {@code group|discipline|number|from|to} rows of {@link #SPANS}. */
    static List<SubgroupRow> subgroups(UUID studentId, String aggregated) {
        if (aggregated == null || aggregated.isBlank()) {
            return List.of();
        }
        List<SubgroupRow> rows = new ArrayList<>();
        for (String item : aggregated.split(",")) {
            String[] parts = item.split("\\|", -1);
            rows.add(new SubgroupRow(UUID.fromString(parts[0]), new SubgroupSpan(studentId,
                    parts[1].isEmpty() ? null : UUID.fromString(parts[1]), Integer.parseInt(parts[2]),
                    LocalDate.parse(parts[3]), parts[4].isEmpty() ? null : LocalDate.parse(parts[4]))));
        }
        return List.copyOf(rows);
    }

    private static GradebookRef gradebook(Tuple row) {
        GradeScale scale = EffectiveScale.of(text(row.get("own_scale")), text(row.get("discipline_scale")),
                text(row.get("college_scale"))).scale();
        return new GradebookRef(uuid(row.get("id")), uuid(row.get("semester_id")), uuid(row.get("group_id")),
                uuid(row.get("discipline_id")), number(row.get("revision")), scale);
    }

    private LocalDate today() {
        return clock.instant().atZone(TimeConfig.KYIV).toLocalDate();
    }

    private static BigDecimal decimal(Object value) {
        return switch (value) {
            case null -> null;
            case BigDecimal decimal -> decimal;
            default -> new BigDecimal(value.toString());
        };
    }

    @SuppressWarnings("unchecked")
    private static List<Tuple> rows(Query query) {
        return query.getResultList();
    }

    /** The row summary (its {@code lastControlPeriod} computed) and the КП values the student sees. */
    private record Summary(GradeAverages.Summary averages, List<StudentControlPeriod> controlPeriods) {
    }

    /** One gradebook read for the student: the membership, the column rows (raw and parsed) and what is visible. */
    private record GradebookView(Membership membership, List<Tuple> tuples, Map<UUID, StudentColumnRow> rows,
                                 Predicate<StudentColumnRow> visible, LocalDate today) {
    }

    private record Memberships(Map<UUID, Membership> byGradebook, List<SubgroupRow> subgroups) {
    }

    /** A membership span clipped to the semester. */
    private record Span(LocalDate from, LocalDate to) {

        boolean covers(LocalDate date) {
            return !date.isBefore(from) && !date.isAfter(to);
        }
    }

    /** A subgroup assignment of the student with the group it belongs to. */
    record SubgroupRow(UUID groupId, SubgroupSpan span) {
    }

    /** The student in one gradebook's group: the spans inside the semester. */
    private record Membership(GradebookRef gradebook, List<Span> spans) {

        Membership with(Span span) {
            List<Span> all = new ArrayList<>(spans);
            all.add(span);
            return new Membership(gradebook, List.copyOf(all));
        }

        LocalDate from() {
            return spans.stream().map(Span::from).min(LocalDate::compareTo).orElseThrow();
        }

        LocalDate to() {
            return spans.stream().map(Span::to).max(LocalDate::compareTo).orElseThrow();
        }

        /**
         * A column on {@code date} is the student's when they were in the group then and, for a subgroup column,
         * in that subgroup of the discipline on that date ({@link Subgroups#resolve}).
         */
        boolean sees(LocalDate date, int subgroupNumber, Collection<SubgroupRow> subgroups) {
            if (spans.stream().noneMatch(span -> span.covers(date))) {
                return false;
            }
            if (subgroupNumber == 0) {
                return true;
            }
            List<SubgroupSpan> ofGroup = subgroups.stream()
                    .filter(row -> row.groupId().equals(gradebook.groupId())).map(SubgroupRow::span).toList();
            if (ofGroup.isEmpty()) {
                return false;
            }
            // усі рядки — цього самого студента
            OptionalInt number = Subgroups.resolve(ofGroup, ofGroup.getFirst().studentId(),
                    gradebook.disciplineId(), date);
            return number.equals(OptionalInt.of(subgroupNumber));
        }
    }
}
