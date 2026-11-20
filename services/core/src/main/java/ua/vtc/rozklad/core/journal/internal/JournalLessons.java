package ua.vtc.rozklad.core.journal.internal;

import jakarta.persistence.EntityManager;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
import java.util.stream.Stream;
import org.springframework.stereotype.Component;
import ua.vtc.rozklad.core.timetable.LessonStatus;

/**
 * Reads what the journal needs from the timetable, the substitutions and the load as light projections, one query
 * each (the way {@code accounting} reads lessons).
 */
@Component
class JournalLessons {

    private final EntityManager entityManager;

    JournalLessons(EntityManager entityManager) {
        this.entityManager = entityManager;
    }

    /** SCHEDULED lessons of the group in the semester in {@code [from, to]}, with the lessons their change replaced. */
    List<SyncLesson> scheduled(UUID semesterId, UUID groupId, LocalDate from, LocalDate to) {
        return entityManager.createQuery("""
                        select new ua.vtc.rozklad.core.journal.internal.SyncLesson(
                            l.id, l.disciplineId, l.date, l.pairNumber, l.subgroupNumber, l.teacherId, l.origin,
                            l.lessonKind, l.online, l.changeId, c.originalLessonId, c.swapLessonId)
                        from Lesson l left join Change c on c.id = l.changeId
                        where l.semesterId = :semesterId and l.groupId = :groupId and l.status = :status
                          and l.date between :from and :to
                        """, SyncLesson.class)
                .setParameter("semesterId", semesterId)
                .setParameter("groupId", groupId)
                .setParameter("status", LessonStatus.SCHEDULED)
                .setParameter("from", from)
                .setParameter("to", to)
                .getResultList();
    }

    /** Groups with SCHEDULED lessons or load items in the semester, and their disciplines. */
    List<GroupDiscipline> groupDisciplines(UUID semesterId) {
        List<GroupDiscipline> fromLessons = entityManager.createQuery("""
                        select distinct new ua.vtc.rozklad.core.journal.internal.GroupDiscipline(
                            l.groupId, l.disciplineId)
                        from Lesson l where l.semesterId = :semesterId and l.status = :status
                        """, GroupDiscipline.class)
                .setParameter("semesterId", semesterId)
                .setParameter("status", LessonStatus.SCHEDULED)
                .getResultList();
        List<GroupDiscipline> fromLoad = entityManager.createQuery("""
                        select distinct new ua.vtc.rozklad.core.journal.internal.GroupDiscipline(
                            i.groupId, i.disciplineId)
                        from LoadItem i where i.semesterId = :semesterId
                        """, GroupDiscipline.class)
                .setParameter("semesterId", semesterId)
                .getResultList();
        return Stream.concat(fromLessons.stream(), fromLoad.stream()).distinct().toList();
    }
}
