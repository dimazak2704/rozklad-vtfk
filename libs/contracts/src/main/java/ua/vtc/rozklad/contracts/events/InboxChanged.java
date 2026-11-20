package ua.vtc.rozklad.contracts.events;

import java.time.Instant;
import java.util.Objects;
import java.util.UUID;

/**
 * {@code inbox.changed} v1: notification → core. The in-app inbox of one account changed (an item arrived or was
 * read); {@code unread} is the number of unread items right after the change. Ids and a count only: never a
 * title or a body. Core relays it to the account's own SSE streams as {@code inbox.changed {unread}}; it is a
 * live hint, so a lost one is healed by the client's polling.
 */
public record InboxChanged(
        UUID eventId,
        Instant occurredAt,
        int version,
        UUID accountId,
        long unread) implements PlatformEvent {

    public InboxChanged {
        Objects.requireNonNull(eventId, "eventId");
        Objects.requireNonNull(occurredAt, "occurredAt");
        Objects.requireNonNull(accountId, "accountId");
        if (unread < 0) {
            throw new IllegalArgumentException("unread must be >= 0");
        }
    }

    public InboxChanged(EventEnvelope envelope, UUID accountId, long unread) {
        this(envelope.eventId(), envelope.occurredAt(), envelope.version(), accountId, unread);
    }
}
