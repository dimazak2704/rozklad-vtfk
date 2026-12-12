package ua.vtc.rozklad.core.journal;

import java.util.Collection;
import java.util.List;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;

public interface JournalEntryRepository extends JpaRepository<JournalEntry, UUID> {

    /** Every cell of the gradebook (one indexed query for the gradebook read). */
    List<JournalEntry> findAllByGradebookId(UUID gradebookId);

    /**
     * The cells of the gradebook as plain values, not entities (the gradebook read): {@code [id, columnId,
     * studentId, grade, markId, comment, labelId, overrideReason, version, updatedAt, updatedBy, commentPublic]}.
     */
    @Query("""
            select e.id, e.columnId, e.studentId, e.grade, e.markId, e.comment, e.labelId, e.overrideReason,
                   e.version, e.updatedAt, e.updatedBy, e.commentPublic
            from JournalEntry e where e.gradebookId = :gradebookId
            """)
    List<Object[]> findRowsByGradebookId(UUID gradebookId);

    /** The cells of these columns and students (a batch reads its cells at once and pairs them in memory). */
    List<JournalEntry> findAllByColumnIdInAndStudentIdIn(Collection<UUID> columnIds, Collection<UUID> studentIds);

    List<JournalEntry> findAllByColumnId(UUID columnId);

    long countByColumnId(UUID columnId);

    /** Grades of the gradebook outside {@code [min, max]} (a scale change must not strand them). */
    @Query("""
            select count(e) from JournalEntry e
            where e.gradebookId = :gradebookId and e.grade is not null and (e.grade < :min or e.grade > :max)
            """)
    long countGradesOutside(UUID gradebookId, int min, int max);

    /** Whether the gradebook holds any grade (its owner may change its scale only before the first). */
    boolean existsByGradebookIdAndGradeIsNotNull(UUID gradebookId);

    /** The columns among {@code columnIds} that hold at least one cell. */
    @Query("select distinct e.columnId from JournalEntry e where e.columnId in :columnIds")
    List<UUID> findColumnIdsWithEntries(Collection<UUID> columnIds);
}
