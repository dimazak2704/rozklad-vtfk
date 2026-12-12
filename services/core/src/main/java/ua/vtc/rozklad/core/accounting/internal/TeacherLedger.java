package ua.vtc.rozklad.core.accounting.internal;

import jakarta.persistence.EntityManager;
import java.time.LocalDate;
import java.time.YearMonth;
import java.util.List;
import java.util.Objects;
import java.util.UUID;
import java.util.function.BiPredicate;
import org.springframework.stereotype.Component;
import ua.vtc.rozklad.core.accounting.AccountingQueries.TeacherLesson;
import ua.vtc.rozklad.core.timetable.LessonStatus;

/**
 * The ledger seen from one teacher: the SCHEDULED dated lessons of the teacher in a month, with the same "ended"
 * rule and hours per pair as {@link HoursLedger} uses for {@code fact}. One query over
 * {@code idx_lesson_teacher_date}.
 */
@Component
class TeacherLedger {

    private static final String SELECT = """
            select new ua.vtc.rozklad.core.accounting.internal.TeacherLessonFact(
                l.id, l.semesterId, l.date, l.pairNumber, l.groupId, l.disciplineId, l.subgroupNumber, l.streamId,
                l.origin)
            from Lesson l
            where l.teacherId = :teacherId and l.status = :status and l.date between :from and :to
            order by l.date, l.pairNumber, l.groupId, l.subgroupNumber
            """;

    private final EntityManager entityManager;

    TeacherLedger(EntityManager entityManager) {
        this.entityManager = entityManager;
    }

    List<TeacherLesson> lessons(UUID teacherId, YearMonth month, BiPredicate<LocalDate, Integer> ended,
                                int hoursPerPair) {
        Objects.requireNonNull(teacherId, "teacherId");
        Objects.requireNonNull(month, "month");
        return entityManager.createQuery(SELECT, TeacherLessonFact.class)
                .setParameter("teacherId", teacherId)
                .setParameter("status", LessonStatus.SCHEDULED)
                .setParameter("from", month.atDay(1))
                .setParameter("to", month.atEndOfMonth())
                .getResultList().stream()
                .map(fact -> new TeacherLesson(fact.lessonId(), fact.semesterId(), fact.date(), fact.pair(),
                        fact.groupId(), fact.disciplineId(), fact.subgroup(), fact.streamId(), fact.origin(),
                        ended.test(fact.date(), fact.pair()), hoursPerPair))
                .toList();
    }
}
