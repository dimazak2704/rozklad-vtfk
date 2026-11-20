package ua.vtc.rozklad.contracts.events;

import java.time.Instant;
import java.util.List;
import java.util.Objects;
import java.util.UUID;

/**
 * {@code rating.snapshot.published} v1: core → notification. An approved rating snapshot was published; the
 * students in it may be told. Ids only (DEC-09): places and scores are fetched by the consumer at send time.
 * Pre-declared in wave 0b; the rating module publishes it and notification consumes it in later waves.
 */
public record RatingSnapshotPublished(
        UUID eventId,
        Instant occurredAt,
        int version,
        UUID snapshotId,
        List<UUID> studentIds) implements PlatformEvent {

    public RatingSnapshotPublished {
        Objects.requireNonNull(eventId, "eventId");
        Objects.requireNonNull(occurredAt, "occurredAt");
        Objects.requireNonNull(snapshotId, "snapshotId");
        studentIds = EventLists.copy(studentIds);
    }

    public RatingSnapshotPublished(EventEnvelope envelope, UUID snapshotId, List<UUID> studentIds) {
        this(envelope.eventId(), envelope.occurredAt(), envelope.version(), snapshotId, studentIds);
    }
}
