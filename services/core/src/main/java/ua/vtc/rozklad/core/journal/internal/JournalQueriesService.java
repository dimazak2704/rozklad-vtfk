package ua.vtc.rozklad.core.journal.internal;

import static ua.vtc.rozklad.core.journal.internal.NativeValues.bool;
import static ua.vtc.rozklad.core.journal.internal.NativeValues.date;
import static ua.vtc.rozklad.core.journal.internal.NativeValues.number;
import static ua.vtc.rozklad.core.journal.internal.NativeValues.text;
import static ua.vtc.rozklad.core.journal.internal.NativeValues.uuid;

import jakarta.persistence.EntityManager;
import jakarta.persistence.Query;
import jakarta.persistence.Tuple;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import java.util.function.IntSupplier;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import ua.vtc.rozklad.core.accounting.AccountingQueries;
import ua.vtc.rozklad.core.journal.ColumnKind;
import ua.vtc.rozklad.core.journal.ColumnState;
import ua.vtc.rozklad.core.journal.FillScope;
import ua.vtc.rozklad.core.journal.FillStats;
import ua.vtc.rozklad.core.journal.GradeAggregate;
import ua.vtc.rozklad.core.journal.GradeAverages;
import ua.vtc.rozklad.core.journal.GradeScale;
import ua.vtc.rozklad.core.journal.GradebookRef;
import ua.vtc.rozklad.core.journal.JournalQueries;
import ua.vtc.rozklad.core.journal.MarkAverageMode;
import ua.vtc.rozklad.core.journal.PendingAttendance;
import ua.vtc.rozklad.core.journal.StudentAbsence;
import ua.vtc.rozklad.core.journal.VisibleGradebook;
import ua.vtc.rozklad.core.journal.internal.GradebookAccess.EffectiveScale;

/**
 * {@link JournalQueries} on PostgreSQL: every method is one native query (the absences read the hours of a pair
 * too, only when a mark has no hours of its own), so the cost does not grow with the journal.
 */
@Service
@Transactional(readOnly = true)
class JournalQueriesService implements JournalQueries {

    private static final String GRADEBOOKS_OF_GROUP = """
            SELECT g.id AS id, g.semester_id AS semester_id, g.group_id AS group_id,
                   g.discipline_id AS discipline_id, g.revision AS revision,
                   g.grade_scale AS own_scale,
                   (SELECT ds.grade_scale FROM discipline_grade_scale ds WHERE ds.discipline_id = g.discipline_id)
                       AS discipline_scale,
                   (SELECT js.default_grade_scale FROM journal_setting js) AS college_scale
            FROM gradebook g
            WHERE g.group_id = :groupId AND g.semester_id = :semesterId
            ORDER BY g.discipline_id
            """;

    /** The teacher's candidates first (a set of ids), then the role facts of those few gradebooks only. */
    private static final String VISIBLE_TO = """
            WITH cand AS (%s)
            SELECT g.id AS id, g.semester_id AS semester_id, g.group_id AS group_id,
                   g.discipline_id AS discipline_id, g.revision AS revision,
                   g.grade_scale AS own_scale,
                   (SELECT ds.grade_scale FROM discipline_grade_scale ds WHERE ds.discipline_id = g.discipline_id)
                       AS discipline_scale,
                   (SELECT js.default_grade_scale FROM journal_setting js) AS college_scale,
                   EXISTS (SELECT 1 FROM (%s) o WHERE o.teacher_id = :teacherId) AS owner,
                   EXISTS (SELECT 1 FROM journal_column c WHERE c.gradebook_id = g.id AND c.kind = 'LESSON'
                           AND c.change_id IS NOT NULL AND c.teacher_id = :teacherId
                           AND c.slot_date >= :substituteSince) AS substitute,
                   sg.curator_teacher_id = :teacherId AS curator
            FROM cand JOIN gradebook g ON g.id = cand.id JOIN student_group sg ON sg.id = g.group_id
            ORDER BY g.id
            """.formatted(GradebookReadService.TEACHER_CANDIDATES, JournalAccess.OWNERS_OF_G);

    private static final String CELLS_OF_GROUP = """
            SELECT e.student_id AS student_id, e.gradebook_id AS gradebook_id, g.discipline_id AS discipline_id,
                   c.kind AS kind, c.state AS state, c.counts_in_average AS counts,
                   coalesce(c.slot_date, c.anchor_date) AS day, c.position AS position,
                   e.grade AS grade, e.mark_id AS mark_id, m.average_mode AS average_mode,
                   m.numeric_value AS numeric_value, g.grade_scale AS own_scale,
                   ds.grade_scale AS discipline_scale,
                   (SELECT jset.default_grade_scale FROM journal_setting jset) AS college_scale
            FROM journal_entry e
                     JOIN gradebook g ON g.id = e.gradebook_id
                     JOIN journal_column c ON c.id = e.column_id
                     LEFT JOIN journal_mark m ON m.id = e.mark_id
                     LEFT JOIN discipline_grade_scale ds ON ds.discipline_id = g.discipline_id
            WHERE g.group_id = :groupId AND g.semester_id = :semesterId
            ORDER BY e.student_id, g.discipline_id
            """;

    /**
     * Absence cells of ACTIVE pairs inside the student's membership in the gradebook's group on the pair's date;
     * {@code %s} narrows to a group or a student.
     */
    private static final String ABSENCES = """
            SELECT e.student_id AS student_id, c.slot_date AS day, c.slot_pair AS pair,
                   g.discipline_id AS discipline_id, m.absence_hours AS hours, m.excused AS excused
            FROM journal_entry e
                     JOIN journal_mark m ON m.id = e.mark_id
                     JOIN journal_column c ON c.id = e.column_id
                     JOIN gradebook g ON g.id = e.gradebook_id
            WHERE m.absence AND c.kind = 'LESSON' AND c.state = 'ACTIVE'
              AND c.slot_date BETWEEN :from AND :to AND %s
              AND EXISTS (SELECT 1 FROM student_membership sm
                          WHERE sm.student_id = e.student_id AND sm.group_id = g.group_id
                            AND sm.valid_from <= c.slot_date
                            AND (sm.valid_to IS NULL OR sm.valid_to >= c.slot_date))
            ORDER BY c.slot_date, c.slot_pair, e.student_id, g.discipline_id
            """;

    private static final String PENDING = """
            SELECT c.id AS id, c.gradebook_id AS gradebook_id, g.group_id AS group_id,
                   g.discipline_id AS discipline_id, c.teacher_id AS teacher_id, c.slot_date AS day,
                   c.slot_pair AS pair, c.subgroup_number AS subgroup, c.change_id IS NOT NULL AS from_change
            FROM journal_column c JOIN gradebook g ON g.id = c.gradebook_id
            WHERE c.kind = 'LESSON' AND c.state = 'ACTIVE' AND c.slot_date = :day %s
              AND NOT EXISTS (SELECT 1 FROM journal_entry e WHERE e.column_id = c.id)
            ORDER BY c.teacher_id NULLS LAST, c.slot_pair, g.group_id, c.subgroup_number, c.id
            """;

    private static final String FILL = """
            SELECT g.id AS id, g.group_id AS group_id, g.discipline_id AS discipline_id,
                   count(*) AS pairs, count(*) FILTER (WHERE x.n > 0) AS filled, coalesce(sum(x.n), 0) AS entries
            FROM journal_column c
                     JOIN gradebook g ON g.id = c.gradebook_id
                     CROSS JOIN LATERAL (SELECT count(*) AS n FROM journal_entry e WHERE e.column_id = c.id) x
            WHERE c.kind = 'LESSON' AND c.state = 'ACTIVE' AND c.slot_date BETWEEN :from AND :to %s
            GROUP BY g.id, g.group_id, g.discipline_id
            ORDER BY g.group_id, g.discipline_id, g.id
            """;

    private static final String READERS = """
            SELECT DISTINCT t.account_id AS account_id FROM teacher t
            WHERE t.account_id IS NOT NULL AND t.id IN (
                SELECT o.teacher_id FROM gradebook g CROSS JOIN LATERAL (%s) o WHERE g.id = :id
                UNION
                SELECT c.teacher_id FROM journal_column c
                WHERE c.gradebook_id = :id AND c.kind = 'LESSON' AND c.change_id IS NOT NULL
                  AND c.slot_date >= :substituteSince
                UNION
                SELECT sg.curator_teacher_id FROM gradebook g JOIN student_group sg ON sg.id = g.group_id
                WHERE g.id = :id
                UNION
                -- VIEWER (wave 1f): a teacher of the group in the semester while teachersSeeGroupJournals is on
                SELECT lt.teacher_id FROM gradebook g
                    JOIN load_item li ON li.semester_id = g.semester_id AND li.group_id = g.group_id
                    JOIN load_item_teacher lt ON lt.load_item_id = li.id
                WHERE g.id = :id
                  AND coalesce((SELECT js.teachers_see_group_journals FROM journal_setting js), false)
                UNION
                SELECT c.teacher_id FROM gradebook g
                    JOIN gradebook g2 ON g2.semester_id = g.semester_id AND g2.group_id = g.group_id
                    JOIN journal_column c ON c.gradebook_id = g2.id
                WHERE g.id = :id AND c.kind = 'LESSON' AND c.state = 'ACTIVE' AND c.change_id IS NULL
                  AND coalesce((SELECT js.teachers_see_group_journals FROM journal_setting js), false))
            ORDER BY t.account_id
            """.formatted(JournalAccess.OWNERS_OF_G);

    private final EntityManager entityManager;
    private final JournalAccess journalAccess;
    private final AccountingQueries accounting;

    JournalQueriesService(EntityManager entityManager, JournalAccess journalAccess, AccountingQueries accounting) {
        this.entityManager = entityManager;
        this.journalAccess = journalAccess;
        this.accounting = accounting;
    }

    @Override
    public List<GradebookRef> gradebooksOfGroup(UUID groupId, UUID semesterId) {
        Objects.requireNonNull(groupId, "groupId");
        Objects.requireNonNull(semesterId, "semesterId");
        return rows(entityManager.createNativeQuery(GRADEBOOKS_OF_GROUP, Tuple.class)
                .setParameter("groupId", groupId)
                .setParameter("semesterId", semesterId)).stream()
                .map(JournalQueriesService::gradebook)
                .toList();
    }

    @Override
    public List<VisibleGradebook> gradebooksVisibleTo(UUID teacherId, UUID semesterId) {
        Objects.requireNonNull(teacherId, "teacherId");
        Objects.requireNonNull(semesterId, "semesterId");
        List<VisibleGradebook> visible = new ArrayList<>();
        for (Tuple row : rows(entityManager.createNativeQuery(VISIBLE_TO, Tuple.class)
                .setParameter("teacherId", teacherId)
                .setParameter("semesterId", semesterId)
                .setParameter("substituteSince", journalAccess.substituteSince()))) {
            // ADMIN is an account role, never a relation to a gradebook
            GradebookAccess.roleOf(bool(row.get("owner")), false, bool(row.get("substitute")),
                            bool(row.get("curator")), false)
                    .ifPresent(role -> visible.add(new VisibleGradebook(gradebook(row), role)));
        }
        return visible;
    }

    @Override
    public List<GradeAggregate> gradeAggregates(UUID groupId, UUID semesterId) {
        Objects.requireNonNull(groupId, "groupId");
        Objects.requireNonNull(semesterId, "semesterId");
        Map<List<UUID>, List<GradeAverages.Cell>> cells = new LinkedHashMap<>();
        Map<List<UUID>, UUID> disciplines = new LinkedHashMap<>();
        Map<List<UUID>, GradeScale> scales = new LinkedHashMap<>();
        for (Tuple row : rows(entityManager.createNativeQuery(CELLS_OF_GROUP, Tuple.class)
                .setParameter("groupId", groupId)
                .setParameter("semesterId", semesterId))) {
            List<UUID> key = List.of(uuid(row.get("student_id")), uuid(row.get("gradebook_id")));
            disciplines.putIfAbsent(key, uuid(row.get("discipline_id")));
            scales.putIfAbsent(key, scale(row));
            String mode = text(row.get("average_mode"));
            Object grade = row.get("grade");
            cells.computeIfAbsent(key, k -> new ArrayList<>()).add(new GradeAverages.Cell(
                    ColumnKind.valueOf(text(row.get("kind"))), ColumnState.valueOf(text(row.get("state"))),
                    bool(row.get("counts")), date(row.get("day")), (int) number(row.get("position")),
                    grade == null ? null : (int) number(grade), uuid(row.get("mark_id")),
                    mode == null ? null : MarkAverageMode.valueOf(mode), decimal(row.get("numeric_value"))));
        }
        List<GradeAggregate> aggregates = new ArrayList<>(cells.size());
        cells.forEach((key, list) -> {
            GradeScale scale = scales.get(key);
            GradeAverages.Summary summary = GradeAverages.summarize(list, scale);
            aggregates.add(new GradeAggregate(key.get(0), key.get(1), disciplines.get(key), summary.average(),
                    summary.gradedCount(), summary.lastControlPeriod(), summary.twos(), summary.notCertified(),
                    scale));
        });
        return aggregates;
    }

    @Override
    public List<StudentAbsence> absenceHours(UUID groupId, LocalDate from, LocalDate to) {
        Objects.requireNonNull(groupId, "groupId");
        return absences("g.group_id = :subject", groupId, from, to);
    }

    @Override
    public List<StudentAbsence> studentAbsences(UUID studentId, LocalDate from, LocalDate to) {
        Objects.requireNonNull(studentId, "studentId");
        return absences("e.student_id = :subject", studentId, from, to);
    }

    @Override
    public List<PendingAttendance> pendingAttendance(UUID teacherId, LocalDate date) {
        Objects.requireNonNull(teacherId, "teacherId");
        Objects.requireNonNull(date, "date");
        return pending(entityManager.createNativeQuery(PENDING.formatted("AND c.teacher_id = :teacherId"),
                Tuple.class).setParameter("teacherId", teacherId).setParameter("day", date));
    }

    @Override
    public List<PendingAttendance> pendingAttendanceOn(LocalDate date) {
        Objects.requireNonNull(date, "date");
        return pending(entityManager.createNativeQuery(PENDING.formatted(""), Tuple.class).setParameter("day", date));
    }

    @Override
    public List<FillStats> fillStats(FillScope scope, LocalDate from, LocalDate to) {
        Objects.requireNonNull(scope, "scope");
        requireRange(from, to);
        String filter = switch (scope) {
            case FillScope.College college -> "";
            case FillScope.Group group -> "AND g.group_id = :subject";
            case FillScope.Teacher teacher -> "AND c.teacher_id = :subject";
            case FillScope.Gradebook gradebook -> "AND g.id = :subject";
        };
        Query query = entityManager.createNativeQuery(FILL.formatted(filter), Tuple.class)
                .setParameter("from", from)
                .setParameter("to", to);
        switch (scope) {
            case FillScope.College college -> {
                // every gradebook: nothing to bind
            }
            case FillScope.Group group -> query.setParameter("subject", group.groupId());
            case FillScope.Teacher teacher -> query.setParameter("subject", teacher.teacherId());
            case FillScope.Gradebook gradebook -> query.setParameter("subject", gradebook.gradebookId());
        }
        return rows(query).stream()
                .map(row -> new FillStats(uuid(row.get("id")), uuid(row.get("group_id")),
                        uuid(row.get("discipline_id")), (int) number(row.get("pairs")),
                        (int) number(row.get("filled")), (int) number(row.get("entries"))))
                .toList();
    }

    @Override
    public Set<UUID> readersOf(UUID gradebookId) {
        Objects.requireNonNull(gradebookId, "gradebookId");
        Set<UUID> readers = new LinkedHashSet<>();
        rows(entityManager.createNativeQuery(READERS, Tuple.class)
                .setParameter("id", gradebookId)
                .setParameter("substituteSince", journalAccess.substituteSince()))
                .forEach(row -> readers.add(uuid(row.get("account_id"))));
        return Set.copyOf(readers);
    }

    /**
     * One row per (student, date, pair): a stream or a merged subgroup pair that holds the absence in several
     * columns counts once, with the most hours (then the first discipline by id); it is excused when any of its
     * columns holds an excused mark (a teacher of the pair knows the reason, DEC-14).
     */
    private List<StudentAbsence> absences(String filter, UUID subject, LocalDate from, LocalDate to) {
        requireRange(from, to);
        List<Tuple> rows = rows(entityManager.createNativeQuery(ABSENCES.formatted(filter), Tuple.class)
                .setParameter("subject", subject)
                .setParameter("from", from)
                .setParameter("to", to));
        IntSupplier pairHours = new PairHours(accounting);
        Map<String, StudentAbsence> once = new LinkedHashMap<>();
        for (Tuple row : rows) {
            Object own = row.get("hours");
            int hours = own == null ? pairHours.getAsInt() : (int) number(own);
            StudentAbsence absence = new StudentAbsence(uuid(row.get("student_id")), date(row.get("day")),
                    (int) number(row.get("pair")), uuid(row.get("discipline_id")), hours, bool(row.get("excused")));
            once.merge(absence.studentId() + "|" + absence.date() + "|" + absence.pair(), absence,
                    JournalQueriesService::once);
        }
        return List.copyOf(once.values());
    }

    private static StudentAbsence once(StudentAbsence kept, StudentAbsence next) {
        StudentAbsence chosen = next.hours() > kept.hours() ? next : kept;
        boolean excused = kept.excused() || next.excused();
        return chosen.excused() == excused ? chosen : new StudentAbsence(chosen.studentId(), chosen.date(),
                chosen.pair(), chosen.disciplineId(), chosen.hours(), excused);
    }

    private static List<PendingAttendance> pending(Query query) {
        return rows(query).stream()
                .map(row -> new PendingAttendance(uuid(row.get("id")), uuid(row.get("gradebook_id")),
                        uuid(row.get("group_id")), uuid(row.get("discipline_id")), uuid(row.get("teacher_id")),
                        date(row.get("day")), (int) number(row.get("pair")), (int) number(row.get("subgroup")),
                        bool(row.get("from_change"))))
                .toList();
    }

    private static GradebookRef gradebook(Tuple row) {
        return new GradebookRef(uuid(row.get("id")), uuid(row.get("semester_id")), uuid(row.get("group_id")),
                uuid(row.get("discipline_id")), number(row.get("revision")), scale(row));
    }

    private static GradeScale scale(Tuple row) {
        return EffectiveScale.of(text(row.get("own_scale")), text(row.get("discipline_scale")),
                text(row.get("college_scale"))).scale();
    }

    private static void requireRange(LocalDate from, LocalDate to) {
        Objects.requireNonNull(from, "from");
        Objects.requireNonNull(to, "to");
        if (to.isBefore(from)) {
            throw new IllegalArgumentException("to must not be before from");
        }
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

    /** The hours of a pair, read once and only when a mark has none of its own. */
    private static final class PairHours implements IntSupplier {

        private final AccountingQueries accounting;
        private Integer hours;

        PairHours(AccountingQueries accounting) {
            this.accounting = accounting;
        }

        @Override
        public int getAsInt() {
            if (hours == null) {
                hours = accounting.hoursPerPair();
            }
            return hours;
        }
    }
}
