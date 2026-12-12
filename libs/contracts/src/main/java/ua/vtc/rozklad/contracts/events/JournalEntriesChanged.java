package ua.vtc.rozklad.contracts.events;

import java.time.Instant;
import java.util.List;
import java.util.Objects;
import java.util.UUID;

/**
 * {@code journal.entries.changed} v1: core → notification. Cells of one gradebook changed for these students
 * (grades, absences, a restored or deleted value, an own column with its cells). Ids only (DEC-09): never a grade,
 * a mark, a comment or a name. The consumer fetches the students' current values at send time, so a corrected or
 * deleted grade goes out in its final state or not at all. {@code occurredAt} is the moment of the edit on core's
 * domain clock; it is also the lower bound the consumer asks core for.
 */
public record JournalEntriesChanged(
        UUID eventId,
        Instant occurredAt,
        int version,
        UUID gradebookId,
        UUID groupId,
        List<UUID> studentIds,
        List<UUID> columnIds) implements PlatformEvent {

    public JournalEntriesChanged {
        Objects.requireNonNull(eventId, "eventId");
        Objects.requireNonNull(occurredAt, "occurredAt");
        Objects.requireNonNull(gradebookId, "gradebookId");
        Objects.requireNonNull(groupId, "groupId");
        studentIds = EventLists.copy(studentIds);
        columnIds = EventLists.copy(columnIds);
    }

    public JournalEntriesChanged(EventEnvelope envelope, UUID gradebookId, UUID groupId, List<UUID> studentIds,
                                 List<UUID> columnIds) {
        this(envelope.eventId(), envelope.occurredAt(), envelope.version(), gradebookId, groupId, studentIds,
                columnIds);
    }
}
