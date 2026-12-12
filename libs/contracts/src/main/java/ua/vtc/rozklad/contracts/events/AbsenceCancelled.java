package ua.vtc.rozklad.contracts.events;

import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.Objects;
import java.util.UUID;
import ua.vtc.rozklad.contracts.AbsenceSource;

/**
 * {@code absence.cancelled}: core → notification, on a real active → cancelled transition of an absence.
 * {@code pairs == null} means the whole day. {@code cancelledBy}: WEB — the teacher in the cabinet,
 * ADMIN — a dispatcher. The reason category and comment are private and intentionally not part of the event.
 * {@code actorAccountId}: the absent teacher's own account when he cancelled it himself (in the cabinet or, as a
 * dispatcher, in the admin panel), otherwise {@code null}; the dispatchers' letter skips that account
 * (additive, 07.12.2026).
 */
public record AbsenceCancelled(
        UUID eventId,
        Instant occurredAt,
        int version,
        UUID absenceId,
        UUID teacherId,
        String teacherName,
        LocalDate dateFrom,
        LocalDate dateTo,
        List<Integer> pairs,
        AbsenceSource cancelledBy,
        UUID actorAccountId) implements RozkladEvent {

    public AbsenceCancelled {
        Objects.requireNonNull(eventId, "eventId");
        Objects.requireNonNull(occurredAt, "occurredAt");
        Objects.requireNonNull(absenceId, "absenceId");
        Objects.requireNonNull(teacherId, "teacherId");
        Objects.requireNonNull(dateFrom, "dateFrom");
        Objects.requireNonNull(dateTo, "dateTo");
        Objects.requireNonNull(cancelledBy, "cancelledBy");
        pairs = EventLists.copyNullable(pairs);
    }

    /** Without {@code actorAccountId} (events of before 07.12.2026). */
    public AbsenceCancelled(UUID eventId, Instant occurredAt, int version, UUID absenceId, UUID teacherId,
                            String teacherName, LocalDate dateFrom, LocalDate dateTo, List<Integer> pairs,
                            AbsenceSource cancelledBy) {
        this(eventId, occurredAt, version, absenceId, teacherId, teacherName, dateFrom, dateTo, pairs, cancelledBy,
                null);
    }

    public AbsenceCancelled(EventEnvelope envelope, UUID absenceId, UUID teacherId, String teacherName,
                            LocalDate dateFrom, LocalDate dateTo, List<Integer> pairs, AbsenceSource cancelledBy,
                            UUID actorAccountId) {
        this(envelope.eventId(), envelope.occurredAt(), envelope.version(), absenceId, teacherId, teacherName,
                dateFrom, dateTo, pairs, cancelledBy, actorAccountId);
    }

    public AbsenceCancelled(EventEnvelope envelope, UUID absenceId, UUID teacherId, String teacherName,
                            LocalDate dateFrom, LocalDate dateTo, List<Integer> pairs, AbsenceSource cancelledBy) {
        this(envelope, absenceId, teacherId, teacherName, dateFrom, dateTo, pairs, cancelledBy, null);
    }
}
