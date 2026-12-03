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
        AbsenceSource cancelledBy) implements RozkladEvent {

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

    public AbsenceCancelled(EventEnvelope envelope, UUID absenceId, UUID teacherId, String teacherName,
                            LocalDate dateFrom, LocalDate dateTo, List<Integer> pairs, AbsenceSource cancelledBy) {
        this(envelope.eventId(), envelope.occurredAt(), envelope.version(), absenceId, teacherId, teacherName,
                dateFrom, dateTo, pairs, cancelledBy);
    }
}
