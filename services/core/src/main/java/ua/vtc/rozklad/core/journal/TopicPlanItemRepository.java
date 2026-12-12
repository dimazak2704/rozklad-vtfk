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

    /** Removes a discipline's program topics in one statement (an import replaces them as a whole). */
    @Modifying(flushAutomatically = true, clearAutomatically = true)
    @Query("delete from TopicPlanItem t where t.disciplineId = :disciplineId")
    int deleteAllOfDiscipline(UUID disciplineId);
}
