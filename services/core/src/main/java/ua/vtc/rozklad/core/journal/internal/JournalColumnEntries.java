package ua.vtc.rozklad.core.journal.internal;

import java.util.Collection;
import java.util.HashSet;
import java.util.Set;
import java.util.UUID;
import org.springframework.stereotype.Component;
import tools.jackson.databind.node.JsonNodeFactory;
import tools.jackson.databind.node.ObjectNode;
import ua.vtc.rozklad.core.journal.AuditOp;
import ua.vtc.rozklad.core.journal.JournalEntryRepository;

/**
 * {@link ColumnEntries} on the journal's cells: a column «has data» when it holds a {@code journal_entry} (§11.3),
 * and a column the sync moved with its data is audited as MOVE with the old and the new slot (§11.9), by the system.
 */
@Component
class JournalColumnEntries implements ColumnEntries {

    private final JournalEntryRepository entries;
    private final JournalAudit audit;

    JournalColumnEntries(JournalEntryRepository entries, JournalAudit audit) {
        this.entries = entries;
        this.audit = audit;
    }

    @Override
    public Set<UUID> withEntries(Collection<UUID> columnIds) {
        if (columnIds.isEmpty()) {
            return Set.of();
        }
        return new HashSet<>(entries.findColumnIdsWithEntries(columnIds));
    }

    @Override
    public void moved(ColumnMove move) {
        ObjectNode before = JsonNodeFactory.instance.objectNode()
                .put("date", move.fromDate().toString())
                .put("pair", move.fromPair())
                .put("subgroup", move.fromSubgroup());
        ObjectNode after = JsonNodeFactory.instance.objectNode()
                .put("date", move.toDate().toString())
                .put("pair", move.toPair())
                .put("subgroup", move.toSubgroup())
                .put("lessonId", move.lessonId() == null ? null : move.lessonId().toString())
                .put("changeId", move.changeId() == null ? null : move.changeId().toString());
        audit.write(move.gradebookId(), AuditOp.MOVE, JournalAudit.SYSTEM_ACTOR, null, row -> row
                .cell(move.columnId(), null, null)
                .change(before, after));
    }
}
