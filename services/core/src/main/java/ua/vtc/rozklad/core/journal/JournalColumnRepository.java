package ua.vtc.rozklad.core.journal;

import java.time.LocalDate;
import java.util.Collection;
import java.util.List;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;

public interface JournalColumnRepository extends JpaRepository<JournalColumn, UUID> {

    /** LESSON columns of the gradebooks with a slot inside {@code [from, to]}. */
    @Query("""
            select c from JournalColumn c
            where c.gradebookId in :gradebookIds and c.kind = ua.vtc.rozklad.core.journal.ColumnKind.LESSON
              and c.slotDate between :from and :to
            """)
    List<JournalColumn> findLessonColumns(Collection<UUID> gradebookIds, LocalDate from, LocalDate to);

    List<JournalColumn> findAllByGradebookIdOrderBySlotDateAscPositionAscSubgroupNumberAsc(UUID gradebookId);

    boolean existsByLabelId(UUID labelId);
}
