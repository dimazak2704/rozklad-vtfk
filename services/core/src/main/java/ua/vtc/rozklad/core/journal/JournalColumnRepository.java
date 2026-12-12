package ua.vtc.rozklad.core.journal;

import java.time.LocalDate;
import java.util.Collection;
import java.util.List;
import java.util.Optional;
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

    /**
     * Every column of the gradebook with the kind of the change behind it ({@code null} for columns not made by a
     * change) and its lesson log ({@code null} without one): {@code [JournalColumn, ChangeKind, LessonLog]} rows,
     * one query.
     */
    @Query("""
            select c, ch.kind, l from JournalColumn c left join ua.vtc.rozklad.core.substitution.Change ch
              on ch.id = c.changeId
              left join LessonLog l on l.columnId = c.id
            where c.gradebookId = :gradebookId
            """)
    List<Object[]> findAllWithChangeKind(UUID gradebookId);

    List<JournalColumn> findAllByIdInAndGradebookId(Collection<UUID> ids, UUID gradebookId);

    /** The gradebook's column of a system kind that has one per gradebook (SEMESTER_FINAL, EXAM; lane 3-1a). */
    Optional<JournalColumn> findFirstByGradebookIdAndKind(UUID gradebookId, ColumnKind kind);

    /** The columns among {@code ids} made by a change that cancelled the pair (lane 3-1a: batch warnings). */
    @Query("""
            select c.id from JournalColumn c join ua.vtc.rozklad.core.substitution.Change ch on ch.id = c.changeId
            where c.id in :ids and ch.kind = ua.vtc.rozklad.contracts.ChangeKind.CANCEL
            """)
    List<UUID> findCancelledAmong(Collection<UUID> ids);

    /** The gradebook's columns made by a change that cancelled the pair (lane 3-1a: the closing checklist). */
    @Query("""
            select c.id from JournalColumn c join ua.vtc.rozklad.core.substitution.Change ch on ch.id = c.changeId
            where c.gradebookId = :gradebookId and ch.kind = ua.vtc.rozklad.contracts.ChangeKind.CANCEL
            """)
    List<UUID> findCancelledIn(UUID gradebookId);

    /** The largest position of the gradebook's own columns at the date (0 when none). */
    @Query("""
            select coalesce(max(c.position), 0) from JournalColumn c
            where c.gradebookId = :gradebookId and c.kind <> ua.vtc.rozklad.core.journal.ColumnKind.LESSON
              and c.anchorDate = :date
            """)
    int maxCustomPosition(UUID gradebookId, LocalDate date);

    boolean existsByLabelId(UUID labelId);
}
