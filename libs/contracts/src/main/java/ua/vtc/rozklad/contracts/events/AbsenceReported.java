package ua.vtc.rozklad.contracts.events;

import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.Objects;
import java.util.UUID;
import ua.vtc.rozklad.contracts.AbsenceSource;

/**
 * {@code absence.reported}: core → notification. {@code pairs == null} means the whole day.
 * The reason category and comment are private and intentionally not part of the event.
 * {@code actorAccountId}: the absent teacher's own account when he registered it himself (always for WEB and BOT;
 * for ADMIN only when the dispatcher is that teacher), otherwise {@code null}; the dispatchers' letter skips that
 * account (additive, 07.12.2026).
 * {@code affectedLessons}: how many lessons the absence touches when it is reported: the teacher's own lessons in the
 * absent pairs and the ones he was to take over by a change that is not published yet; {@code 0} = nothing to
 * substitute, {@code null} = not known (events of before 22.12.2026).
 */
public record AbsenceReported(
        UUID eventId,
        Instant occurredAt,
        int version,
        UUID absenceId,
        UUID teacherId,
        String teacherName,
        LocalDate dateFrom,
        LocalDate dateTo,
        List<Integer> pairs,
        AbsenceSource source,
        UUID actorAccountId,
        Integer affectedLessons) implements RozkladEvent {

    public AbsenceReported {
        Objects.requireNonNull(eventId, "eventId");
        Objects.requireNonNull(occurredAt, "occurredAt");
        Objects.requireNonNull(absenceId, "absenceId");
        Objects.requireNonNull(teacherId, "teacherId");
        Objects.requireNonNull(dateFrom, "dateFrom");
        Objects.requireNonNull(dateTo, "dateTo");
        Objects.requireNonNull(source, "source");
        pairs = EventLists.copyNullable(pairs);
    }

    /** Without {@code actorAccountId} (events of before 07.12.2026). */
    public AbsenceReported(UUID eventId, Instant occurredAt, int version, UUID absenceId, UUID teacherId,
                           String teacherName, LocalDate dateFrom, LocalDate dateTo, List<Integer> pairs,
                           AbsenceSource source) {
        this(eventId, occurredAt, version, absenceId, teacherId, teacherName, dateFrom, dateTo, pairs, source,
                null, null);
    }

    public AbsenceReported(EventEnvelope envelope, UUID absenceId, UUID teacherId, String teacherName,
                           LocalDate dateFrom, LocalDate dateTo, List<Integer> pairs, AbsenceSource source,
                           UUID actorAccountId, Integer affectedLessons) {
        this(envelope.eventId(), envelope.occurredAt(), envelope.version(), absenceId, teacherId, teacherName,
                dateFrom, dateTo, pairs, source, actorAccountId, affectedLessons);
    }

    public AbsenceReported(EventEnvelope envelope, UUID absenceId, UUID teacherId, String teacherName,
                           LocalDate dateFrom, LocalDate dateTo, List<Integer> pairs, AbsenceSource source,
                           UUID actorAccountId) {
        this(envelope, absenceId, teacherId, teacherName, dateFrom, dateTo, pairs, source, actorAccountId, null);
    }

    public AbsenceReported(EventEnvelope envelope, UUID absenceId, UUID teacherId, String teacherName,
                           LocalDate dateFrom, LocalDate dateTo, List<Integer> pairs, AbsenceSource source) {
        this(envelope, absenceId, teacherId, teacherName, dateFrom, dateTo, pairs, source, null);
    }
}
