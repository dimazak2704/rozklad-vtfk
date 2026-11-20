package ua.vtc.rozklad.core.journal;

import java.time.Instant;
import java.util.List;
import java.util.Objects;
import java.util.UUID;

/**
 * In-process event (ROADMAP §5.9): cells, own columns or student labels of one gradebook changed. Published once
 * per committed write that changed something (a whole batch is one event), inside the writer's transaction, so
 * {@code @ApplicationModuleListener}s get it after the commit. Ids only: listeners read what they need.
 *
 * @param revision       the gradebook's revision after the change
 * @param columnIds      columns whose cells or definition changed, sorted; empty for a student label
 * @param studentIds     students whose cells or labels changed, sorted; empty for a column without cells
 * @param actorAccountId the account that wrote ({@code null} if none), so a live relay can skip the author
 */
public record JournalEntriesChanged(UUID gradebookId, UUID groupId, long revision, List<UUID> columnIds,
                                    List<UUID> studentIds, JournalChangeSource source, Instant occurredAt,
                                    UUID actorAccountId) {

    public JournalEntriesChanged {
        Objects.requireNonNull(gradebookId, "gradebookId");
        Objects.requireNonNull(groupId, "groupId");
        Objects.requireNonNull(source, "source");
        Objects.requireNonNull(occurredAt, "occurredAt");
        columnIds = List.copyOf(columnIds);
        studentIds = List.copyOf(studentIds);
    }

    /** The shape of ROADMAP §5.9, without the author. */
    public JournalEntriesChanged(UUID gradebookId, UUID groupId, long revision, List<UUID> columnIds,
                                 List<UUID> studentIds, JournalChangeSource source, Instant occurredAt) {
        this(gradebookId, groupId, revision, columnIds, studentIds, source, occurredAt, null);
    }
}
