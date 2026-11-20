package ua.vtc.rozklad.core.journal.internal;

import java.time.LocalDate;
import java.util.Collection;
import java.util.Set;
import java.util.UUID;

/**
 * What the column sync needs from the cells of the journal: which columns hold entries (only entries make a column
 * «has data», design §11.3) and the audit of a column that moved with its data. The entries and their audit come
 * with step BE3 ({@code journal_entry}, {@code journal_entry_audit}); until then {@link NoEntriesYet} answers.
 */
public interface ColumnEntries {

    /** The columns among {@code columnIds} that hold at least one entry. */
    Set<UUID> withEntries(Collection<UUID> columnIds);

    /** A LESSON column moved with its entries to another slot (audited as MOVE, §11.9), in the sync's transaction. */
    void moved(ColumnMove move);

    /** Where a column moved from and to, and the lesson (and change) that moved it. */
    record ColumnMove(UUID gradebookId, UUID columnId, LocalDate fromDate, int fromPair, int fromSubgroup,
                      LocalDate toDate, int toPair, int toSubgroup, UUID lessonId, UUID changeId) {
    }
}
