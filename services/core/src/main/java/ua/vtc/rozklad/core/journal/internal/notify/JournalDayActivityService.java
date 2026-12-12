package ua.vtc.rozklad.core.journal.internal.notify;

import jakarta.persistence.EntityManager;
import jakarta.persistence.Tuple;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import ua.vtc.rozklad.core.accounting.AccountingQueries;
import ua.vtc.rozklad.core.journal.JournalDayActivity;
import ua.vtc.rozklad.core.journal.StudentAbsence;
import ua.vtc.rozklad.core.journal.internal.GradebookAccess.EffectiveScale;

/**
 * {@link JournalDayActivity} on PostgreSQL: one native query over the cells of the date's LESSON columns (the hours
 * of a pair are read only when an absence mark has no hours of its own).
 */
@Service
@Transactional(readOnly = true)
class JournalDayActivityService implements JournalDayActivity {

    /** Absence and graded cells of the date's ACTIVE pairs inside the student's membership in the group. */
    private static final String CELLS = """
            SELECT g.group_id AS group_id, e.student_id AS student_id, g.id AS gradebook_id,
                   g.discipline_id AS discipline_id, c.slot_pair AS pair, e.grade AS grade,
                   coalesce(m.absence, false) AS absence, m.absence_hours AS hours,
                   coalesce(m.excused, false) AS excused, g.grade_scale AS own_scale,
                   ds.grade_scale AS discipline_scale,
                   (SELECT js.default_grade_scale FROM journal_setting js) AS college_scale
            FROM journal_entry e
                     JOIN journal_column c ON c.id = e.column_id
                     JOIN gradebook g ON g.id = e.gradebook_id
                     LEFT JOIN journal_mark m ON m.id = e.mark_id
                     LEFT JOIN discipline_grade_scale ds ON ds.discipline_id = g.discipline_id
            WHERE c.kind = 'LESSON' AND c.state = 'ACTIVE' AND c.slot_date = :day
              AND (e.grade IS NOT NULL OR m.absence)
              AND EXISTS (SELECT 1 FROM student_membership sm
                          WHERE sm.student_id = e.student_id AND sm.group_id = g.group_id
                            AND sm.valid_from <= c.slot_date
                            AND (sm.valid_to IS NULL OR sm.valid_to >= c.slot_date))
            ORDER BY g.group_id, c.slot_pair, e.student_id, g.discipline_id
            """;

    private final EntityManager entityManager;
    private final AccountingQueries accounting;

    JournalDayActivityService(EntityManager entityManager, AccountingQueries accounting) {
        this.entityManager = entityManager;
        this.accounting = accounting;
    }

    @Override
    public DayActivity lessonsOn(LocalDate date) {
        Objects.requireNonNull(date, "date");
        @SuppressWarnings("unchecked")
        List<Tuple> rows = entityManager.createNativeQuery(CELLS, Tuple.class).setParameter("day", date)
                .getResultList();
        Integer pairHours = null;
        Map<String, GroupAbsence> absences = new LinkedHashMap<>();
        List<GroupGrade> grades = new ArrayList<>();
        for (Tuple row : rows) {
            UUID groupId = Rows.uuid(row.get("group_id"));
            UUID studentId = Rows.uuid(row.get("student_id"));
            UUID disciplineId = Rows.uuid(row.get("discipline_id"));
            int pair = Rows.integer(row.get("pair"));
            if (Rows.bool(row.get("absence"))) {
                Object own = row.get("hours");
                int hours;
                if (own != null) {
                    hours = Rows.integer(own);
                } else {
                    if (pairHours == null) {
                        pairHours = accounting.hoursPerPair();
                    }
                    hours = pairHours;
                }
                GroupAbsence absence = new GroupAbsence(groupId, new StudentAbsence(studentId, date, pair,
                        disciplineId, hours, Rows.bool(row.get("excused"))));
                absences.merge(studentId + "|" + pair, absence, JournalDayActivityService::once);
            }
            Object grade = row.get("grade");
            if (grade != null) {
                grades.add(new GroupGrade(groupId, studentId, Rows.uuid(row.get("gradebook_id")), disciplineId, pair,
                        Rows.integer(grade), EffectiveScale.of(Rows.text(row.get("own_scale")),
                        Rows.text(row.get("discipline_scale")), Rows.text(row.get("college_scale"))).scale()));
            }
        }
        return new DayActivity(date, List.copyOf(absences.values()), grades);
    }

    /** As {@code JournalQueries}: one row per (student, pair), the most hours, excused when any column is. */
    private static GroupAbsence once(GroupAbsence kept, GroupAbsence next) {
        StudentAbsence a = kept.absence();
        StudentAbsence b = next.absence();
        GroupAbsence chosen = b.hours() > a.hours() ? next : kept;
        boolean excused = a.excused() || b.excused();
        StudentAbsence c = chosen.absence();
        return c.excused() == excused ? chosen : new GroupAbsence(chosen.groupId(),
                new StudentAbsence(c.studentId(), c.date(), c.pair(), c.disciplineId(), c.hours(), excused));
    }
}
