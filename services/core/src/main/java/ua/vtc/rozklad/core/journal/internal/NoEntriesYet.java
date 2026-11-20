package ua.vtc.rozklad.core.journal.internal;

import java.util.Collection;
import java.util.Set;
import java.util.UUID;
import org.springframework.stereotype.Component;

/**
 * {@link ColumnEntries} before the journal has cells (step BE3 replaces this bean with the real one): no column
 * holds entries, so a column whose pair is gone is deleted, and a move has nothing to audit.
 */
@Component
class NoEntriesYet implements ColumnEntries {

    @Override
    public Set<UUID> withEntries(Collection<UUID> columnIds) {
        return Set.of();
    }

    @Override
    public void moved(ColumnMove move) {
        // записів ще немає (BE3): аудиту переносу нема що записати
    }
}
