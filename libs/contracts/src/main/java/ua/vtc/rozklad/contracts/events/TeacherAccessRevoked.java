package ua.vtc.rozklad.contracts.events;

import java.time.Instant;
import java.util.Objects;
import java.util.UUID;

/**
 * {@code teacher.access-revoked}: core → notification. An administrator revoked the access of the account linked to
 * the teacher («Доступи» → «Відкликати доступ»). Sign-in stops in {@code auth} and letters stop by themselves (their
 * recipients are read from core before every letter), but a Telegram chat is bound to the teacher, not to the account:
 * notification unlinks it, so the chat gets no more private messages and cannot report absences.
 *
 * <p>Restoring the access sends no event: the teacher connects Telegram again in the cabinet.
 */
public record TeacherAccessRevoked(
        UUID eventId,
        Instant occurredAt,
        int version,
        UUID teacherId) implements RozkladEvent {

    public TeacherAccessRevoked {
        Objects.requireNonNull(eventId, "eventId");
        Objects.requireNonNull(occurredAt, "occurredAt");
        Objects.requireNonNull(teacherId, "teacherId");
    }

    public TeacherAccessRevoked(EventEnvelope envelope, UUID teacherId) {
        this(envelope.eventId(), envelope.occurredAt(), envelope.version(), teacherId);
    }
}
