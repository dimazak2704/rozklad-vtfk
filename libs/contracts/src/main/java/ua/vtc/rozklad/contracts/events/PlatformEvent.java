package ua.vtc.rozklad.contracts.events;

import java.time.Instant;
import java.util.UUID;

/**
 * Integration events of the diploma platform (inbox, rating, journal), exchanged on the same exchange
 * {@link RozkladEvents#EXCHANGE} with the same flat envelope as {@link RozkladEvent}. They form their own sealed
 * family, so the exhaustive {@code switch} statements over {@link RozkladEvent} in the coursework consumers stay
 * untouched; topology is in {@link PlatformEvents}.
 */
public sealed interface PlatformEvent permits InboxChanged, RatingSnapshotPublished, JournalEntriesChanged {

    UUID eventId();

    Instant occurredAt();

    /** Payload schema version, currently {@value RozkladEvents#SCHEMA_VERSION}. */
    int version();
}
