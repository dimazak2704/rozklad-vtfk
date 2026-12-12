package ua.vtc.rozklad.core.journal;

import java.util.Collection;
import java.util.List;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;

public interface TopicPlanItemRepository extends JpaRepository<TopicPlanItem, UUID> {

    List<TopicPlanItem> findAllByGradebookIdOrderByPosition(UUID gradebookId);

    List<TopicPlanItem> findAllByGradebookIdInOrderByPosition(Collection<UUID> gradebookIds);

    List<TopicPlanItem> findAllByDisciplineIdOrderByPosition(UUID disciplineId);

    /**
     * The ACTIVE LESSON columns of the gradebooks with the kind of the change behind each ({@code null}: not made by
     * a change) and its lesson log ({@code null}: none): {@code [JournalColumn, ChangeKind, LessonLog]}, one query.
     */
    @Query("""
            select c, ch.kind, l from JournalColumn c
              left join ua.vtc.rozklad.core.substitution.Change ch on ch.id = c.changeId
              left join LessonLog l on l.columnId = c.id
            where c.gradebookId in :gradebookIds
              and c.kind = ua.vtc.rozklad.core.journal.ColumnKind.LESSON
              and c.state = ua.vtc.rozklad.core.journal.ColumnState.ACTIVE
            """)
    List<Object[]> findLessonPairs(Collection<UUID> gradebookIds);

    /** {@code [count, sum of hours, newest created_at]} of a discipline's program topics. */
    @Query("""
            select count(t), coalesce(sum(t.hours), 0), max(t.createdAt) from TopicPlanItem t
            where t.disciplineId = :disciplineId
            """)
    List<Object[]> programSummary(UUID disciplineId);

    /** Removes a discipline's program topics in one statement (an import replaces them as a whole). */
    @Modifying(flushAutomatically = true, clearAutomatically = true)
    @Query("delete from TopicPlanItem t where t.disciplineId = :disciplineId")
    int deleteAllOfDiscipline(UUID disciplineId);
}
