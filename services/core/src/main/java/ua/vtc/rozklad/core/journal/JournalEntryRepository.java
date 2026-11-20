package ua.vtc.rozklad.core.journal;

import java.util.Collection;
import java.util.List;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;

public interface JournalEntryRepository extends JpaRepository<JournalEntry, UUID> {

    /** Every cell of the gradebook (one indexed query for the gradebook read). */
    List<JournalEntry> findAllByGradebookId(UUID gradebookId);

    /** The cells of these columns and students (a batch reads its cells at once and pairs them in memory). */
    List<JournalEntry> findAllByColumnIdInAndStudentIdIn(Collection<UUID> columnIds, Collection<UUID> studentIds);

    List<JournalEntry> findAllByColumnId(UUID columnId);

    /** The columns among {@code columnIds} that hold at least one cell. */
    @Query("select distinct e.columnId from JournalEntry e where e.columnId in :columnIds")
    List<UUID> findColumnIdsWithEntries(Collection<UUID> columnIds);
}
