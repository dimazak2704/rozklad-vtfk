package ua.vtc.rozklad.core.curator.internal;

import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
import ua.vtc.rozklad.core.curator.AbsenceLevel;

/**
 * Wire shapes of the curator's internals for notification (lane 3-3a; fixtures
 * {@code testdata/contracts/notify/curator-digests.json} and {@code curator-alerts-ack.json}). Additive only.
 * Student names are short («Тестенко О.») and go only to the curator's private chat (personal kinds).
 */
public final class CuratorNotifyDtos {

    private CuratorNotifyDtos() {
    }

    /**
     * {@code GET /api/internal/notify/curator/digests?date=}: one entry per curated group (curator with an account)
     * that has anything to tell on the date: absences or grades at the date's pairs, or undelivered threshold alerts.
     * With {@code alertsOnly} the day's absences and grades are left out (empty) and only groups with alerts listed.
     */
    public record CuratorDigestsDto(LocalDate date, Instant asOf, boolean alertsOnly, List<GroupDigestDto> groups) {

        public CuratorDigestsDto {
            groups = List.copyOf(groups);
        }
    }

    public record GroupDigestDto(GroupDto group, CuratorDto curator, DayAbsencesDto absences, DayGradesDto grades,
                                 List<AlertDto> alerts) {

        public GroupDigestDto {
            alerts = List.copyOf(alerts);
        }
    }

    public record GroupDto(UUID id, String code) {
    }

    /** The curator the digest is addressed to. */
    public record CuratorDto(UUID teacherId, UUID accountId) {
    }

    public record StudentDto(UUID id, String shortName) {
    }

    /**
     * Absences at the date's pairs: students absent at least once, hours, of them unexcused (DEC-14: mark flag or a
     * curator's excuse covering the date); rows by unexcused hours, then roster order.
     */
    public record DayAbsencesDto(int students, int hours, int unexcusedHours, List<StudentDayDto> rows) {

        public DayAbsencesDto {
            rows = List.copyOf(rows);
        }

        static final DayAbsencesDto NONE = new DayAbsencesDto(0, 0, 0, List.of());
    }

    public record StudentDayDto(StudentDto student, int pairs, int hours, int unexcusedHours) {
    }

    /** Grades at the date's pairs; {@code unsatisfactory} by each gradebook's scale; rows only for those. */
    public record DayGradesDto(int count, int unsatisfactory, List<StudentGradesDto> rows) {

        public DayGradesDto {
            rows = List.copyOf(rows);
        }

        static final DayGradesDto NONE = new DayGradesDto(0, 0, List.of());
    }

    public record StudentGradesDto(StudentDto student, int unsatisfactory) {
    }

    /**
     * An undelivered alert: the student reached {@code threshold} unexcused hours ({@code measuredHours} when
     * raised) in {@code period} ({@code SEMESTER} or {@code YYYY-MM}). Ack it after delivery.
     */
    public record AlertDto(UUID id, StudentDto student, String kind, AbsenceLevel level, int threshold, String period,
                           int measuredHours, Instant raisedAt) {
    }

    /** {@code POST /api/internal/notify/curator/alerts/ack} body. */
    public record AckRequest(List<UUID> ids) {
    }

    /** How many of the ids were marked delivered now (repeated or unknown ids count 0). */
    public record AckResult(int acked) {
    }
}
