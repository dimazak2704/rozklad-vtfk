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
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.OptionalInt;
import java.util.UUID;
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
import ua.vtc.rozklad.core.journal.StudentGradebook;
import ua.vtc.rozklad.core.journal.StudentGradebookEntries;
import ua.vtc.rozklad.core.journal.StudentGradebookEntries.Cell;
import ua.vtc.rozklad.core.journal.StudentGradebookEntries.Column;
import ua.vtc.rozklad.core.journal.StudentGradebookEntries.Label;
import ua.vtc.rozklad.core.journal.StudentGradebookEntries.Mark;
import ua.vtc.rozklad.core.journal.StudentGradebookEntries.StudentLabel;
import ua.vtc.rozklad.core.journal.StudentJournalQueries;
import ua.vtc.rozklad.core.journal.internal.GradebookAccess.EffectiveScale;
import ua.vtc.rozklad.core.shared.time.TimeConfig;

/**
 * {@link StudentJournalQueries} on PostgreSQL. SQL narrows to the student, the gradebook (or the semester), shown
 * states and dates up to today; the membership spans and the subgroup on each column's date are applied in memory
 * from the student's own rows, the same rules as {@link CellRules#inColumn}. Visibility flags are applied in SQL
 * (a hidden label is never joined) and in the mapping (a hidden comment is never copied).
 */
@Service
@Transactional(readOnly = true)
class StudentJournalQueriesService implements StudentJournalQueries {

    private static final String SCALES = """
            g.grade_scale AS own_scale,
            (SELECT ds.grade_scale FROM discipline_grade_scale ds WHERE ds.discipline_id = g.discipline_id)
                AS discipline_scale,
            (SELECT js.default_grade_scale FROM journal_setting js) AS college_scale""";

    /** One row per membership span of the student in a gradebook's group that overlaps the semester. */
    private static final String SPANS = """
            SELECT g.id AS id, g.semester_id AS semester_id, g.group_id AS group_id,
                   g.discipline_id AS discipline_id, g.revision AS revision, %s,
                   greatest(sm.valid_from, s.starts_on) AS member_from,
                   least(coalesce(sm.valid_to, s.ends_on), s.ends_on) AS member_to
            FROM gradebook g
                     JOIN semester s ON s.id = g.semester_id
                     JOIN student_membership sm ON sm.group_id = g.group_id AND sm.student_id = :studentId
            WHERE %s AND sm.valid_from <= s.ends_on AND (sm.valid_to IS NULL OR sm.valid_to >= s.starts_on)
            ORDER BY g.discipline_id, g.id, sm.valid_from
            """;

    private static final String SUBGROUPS = """
            SELECT ss.group_id AS group_id, ss.discipline_id AS discipline_id, ss.subgroup_number AS number,
                   ss.valid_from AS valid_from, ss.valid_to AS valid_to
            FROM student_subgroup ss
            WHERE ss.student_id = :studentId AND ss.semester_id = :semesterId
            """;

    /** The student's cells in shown columns of the semester up to today, for the summaries. */
    private static final String SEMESTER_CELLS = """
            SELECT e.gradebook_id AS gradebook_id, c.kind AS kind, c.state AS state, c.counts_in_average AS counts,
                   coalesce(c.slot_date, c.anchor_date) AS day, c.position AS position,
                   c.subgroup_number AS subgroup, e.grade AS grade, e.mark_id AS mark_id,
                   m.average_mode AS average_mode, m.numeric_value AS numeric_value
            FROM journal_entry e
                     JOIN journal_column c ON c.id = e.column_id
                     JOIN gradebook g ON g.id = e.gradebook_id
                     LEFT JOIN journal_mark m ON m.id = e.mark_id
            WHERE e.student_id = :studentId AND g.semester_id = :semesterId AND c.state <> 'HIDDEN'
              AND coalesce(c.slot_date, c.anchor_date) <= :today
            """;

    /**
     * Shown columns of the gradebook up to today with the student's own cell, its mark, the visible labels of the
     * cell and the column, and the pair's topic. Hidden labels are not joined at all.
     */
    private static final String COLUMNS = """
            SELECT c.id AS id, c.kind AS kind, c.state AS state, coalesce(c.slot_date, c.anchor_date) AS day,
                   c.slot_pair AS pair, c.subgroup_number AS subgroup, c.lesson_kind AS lesson_kind,
                   c.title AS title, c.short_title AS short_title, c.position AS position,
                   c.counts_in_average AS counts, ll.topic AS topic,
                   cl.id AS column_label_id, cl.target AS column_label_target, cl.name AS column_label_name,
                   cl.meaning AS column_label_meaning, cl.color_token AS column_label_color,
                   e.grade AS grade, e.mark_id AS mark_id, e.comment AS comment, e.comment_public AS comment_public,
                   e.updated_at AS updated_at,
                   m.code AS mark_code, m.meaning AS mark_meaning, m.absence AS mark_absence,
                   m.excused AS mark_excused, m.average_mode AS average_mode, m.numeric_value AS numeric_value,
                   m.color_token AS mark_color,
                   el.id AS cell_label_id, el.target AS cell_label_target, el.name AS cell_label_name,
                   el.meaning AS cell_label_meaning, el.color_token AS cell_label_color
            FROM journal_column c
                     LEFT JOIN lesson_log ll ON ll.column_id = c.id
                     LEFT JOIN journal_label cl ON cl.id = c.label_id AND cl.visible_to_student
                     LEFT JOIN journal_entry e ON e.column_id = c.id AND e.student_id = :studentId
                     LEFT JOIN journal_mark m ON m.id = e.mark_id
                     LEFT JOIN journal_label el ON el.id = e.label_id AND el.visible_to_student
            WHERE c.gradebook_id = :gradebookId AND c.state <> 'HIDDEN'
              AND coalesce(c.slot_date, c.anchor_date) <= :today
            ORDER BY day, c.position, c.subgroup_number, c.id
            """;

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

    private final EntityManager entityManager;
    private final JournalQueries journalQueries;
    private final Clock clock;

    StudentJournalQueriesService(EntityManager entityManager, JournalQueries journalQueries, Clock clock) {
        this.entityManager = entityManager;
        this.journalQueries = journalQueries;
        this.clock = clock;
    }

    @Override
    public List<StudentGradebook> studentGradebooks(UUID studentId, UUID semesterId) {
        Objects.requireNonNull(studentId, "studentId");
        Objects.requireNonNull(semesterId, "semesterId");
        Map<UUID, Membership> memberships = memberships(rows(entityManager.createNativeQuery(
                        SPANS.formatted(SCALES, "g.semester_id = :semesterId"), Tuple.class)
                .setParameter("studentId", studentId)
                .setParameter("semesterId", semesterId)));
        if (memberships.isEmpty()) {
            return List.of();
        }
        List<SubgroupRow> subgroups = subgroups(studentId, semesterId);
        Map<UUID, List<GradeAverages.Cell>> cells = new LinkedHashMap<>();
        for (Tuple row : rows(entityManager.createNativeQuery(SEMESTER_CELLS, Tuple.class)
                .setParameter("studentId", studentId)
                .setParameter("semesterId", semesterId)
                .setParameter("today", today()))) {
            Membership membership = memberships.get(uuid(row.get("gradebook_id")));
            LocalDate day = date(row.get("day"));
            if (membership == null || !membership.sees(day, (int) number(row.get("subgroup")), subgroups)) {
                continue;
            }
            String mode = text(row.get("average_mode"));
            Object grade = row.get("grade");
            cells.computeIfAbsent(membership.gradebook().id(), id -> new ArrayList<>()).add(new GradeAverages.Cell(
                    ColumnKind.valueOf(text(row.get("kind"))), ColumnState.valueOf(text(row.get("state"))),
                    bool(row.get("counts")), day, (int) number(row.get("position")),
                    grade == null ? null : (int) number(grade), uuid(row.get("mark_id")),
                    mode == null ? null : MarkAverageMode.valueOf(mode), decimal(row.get("numeric_value"))));
        }
        List<StudentGradebook> result = new ArrayList<>(memberships.size());
        for (Membership membership : memberships.values()) {
            GradebookRef gradebook = membership.gradebook();
            GradeAverages.Summary summary = GradeAverages.summarize(
                    cells.getOrDefault(gradebook.id(), List.of()), gradebook.gradeScale());
            result.add(new StudentGradebook(gradebook, membership.from(), membership.to(), summary.average(),
                    summary.gradedCount(), summary.lastControlPeriod(), summary.twos(), summary.notCertified()));
        }
        return result;
    }

    @Override
    public Optional<StudentGradebookEntries> studentEntries(UUID studentId, UUID gradebookId) {
        Objects.requireNonNull(studentId, "studentId");
        Objects.requireNonNull(gradebookId, "gradebookId");
        Map<UUID, Membership> memberships = memberships(rows(entityManager.createNativeQuery(
                        SPANS.formatted(SCALES, "g.id = :gradebookId"), Tuple.class)
                .setParameter("studentId", studentId)
                .setParameter("gradebookId", gradebookId)));
        Membership membership = memberships.get(gradebookId);
        if (membership == null) {
            return Optional.empty();
        }
        GradebookRef gradebook = membership.gradebook();
        List<SubgroupRow> subgroups = subgroups(studentId, gradebook.semesterId());
        LocalDate today = today();
        List<Column> columns = new ArrayList<>();
        List<Cell> cells = new ArrayList<>();
        Map<UUID, Mark> marks = new LinkedHashMap<>();
        Map<UUID, Label> labels = new LinkedHashMap<>();
        for (Tuple row : rows(entityManager.createNativeQuery(COLUMNS, Tuple.class)
                .setParameter("studentId", studentId)
                .setParameter("gradebookId", gradebookId)
                .setParameter("today", today))) {
            LocalDate day = date(row.get("day"));
            int subgroup = (int) number(row.get("subgroup"));
            if (!membership.sees(day, subgroup, subgroups)) {
                continue;
            }
            UUID columnId = uuid(row.get("id"));
            Label columnLabel = label(row, "column_label_");
            if (columnLabel != null) {
                labels.putIfAbsent(columnLabel.id(), columnLabel);
            }
            String lessonKind = text(row.get("lesson_kind"));
            Object pair = row.get("pair");
            columns.add(new Column(columnId, ColumnKind.valueOf(text(row.get("kind"))), day,
                    pair == null ? null : (int) number(pair), subgroup,
                    lessonKind == null ? null : LessonKind.valueOf(lessonKind), text(row.get("title")),
                    text(row.get("short_title")), (int) number(row.get("position")), bool(row.get("counts")),
                    columnLabel == null ? null : columnLabel.id(), text(row.get("topic"))));
            cell(row, columnId).ifPresent(cell -> {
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
                .setParameter("today", today))) {
            Label label = label(row, "");
            labels.putIfAbsent(label.id(), label);
            studentLabels.add(new StudentLabel(label.id(), date(row.get("valid_from")), date(row.get("valid_to"))));
        }
        return Optional.of(new StudentGradebookEntries(gradebook, columns, cells, List.copyOf(marks.values()),
                List.copyOf(labels.values()), studentLabels));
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

    /** The spans of each gradebook folded into one membership (a student who left and came back has several). */
    private static Map<UUID, Membership> memberships(List<Tuple> rows) {
        Map<UUID, Membership> memberships = new LinkedHashMap<>();
        for (Tuple row : rows) {
            Span span = new Span(date(row.get("member_from")), date(row.get("member_to")));
            memberships.merge(uuid(row.get("id")), new Membership(gradebook(row), List.of(span)),
                    (kept, next) -> kept.with(span));
        }
        return memberships;
    }

    private List<SubgroupRow> subgroups(UUID studentId, UUID semesterId) {
        return rows(entityManager.createNativeQuery(SUBGROUPS, Tuple.class)
                .setParameter("studentId", studentId)
                .setParameter("semesterId", semesterId)).stream()
                .map(row -> new SubgroupRow(uuid(row.get("group_id")), new SubgroupSpan(studentId,
                        uuid(row.get("discipline_id")), (int) number(row.get("number")),
                        date(row.get("valid_from")), date(row.get("valid_to")))))
                .toList();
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

    /** A membership span clipped to the semester. */
    private record Span(LocalDate from, LocalDate to) {

        boolean covers(LocalDate date) {
            return !date.isBefore(from) && !date.isAfter(to);
        }
    }

    /** A subgroup assignment of the student with the group it belongs to. */
    private record SubgroupRow(UUID groupId, SubgroupSpan span) {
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
