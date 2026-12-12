package ua.vtc.rozklad.notification.core;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;

/**
 * What core's {@code /api/internal/notify/**} tells notification for teachers and curators (diploma lane 3-3a): the
 * pairs still waiting for the roll call and the curators' daily summaries with threshold alerts. Mirrors core's
 * {@code journal.internal.notify.PendingDtos} and {@code curator.internal.CuratorNotifyDtos}; fixtures in
 * {@code testdata/contracts/notify/} (owned by core); unknown fields are ignored and absent lists read as empty.
 */
public final class StaffNotifyDtos {

    private StaffNotifyDtos() {
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    public record Group(UUID id, String code) {
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    public record Discipline(UUID id, String shortName, String name) {

        /** The short name, otherwise the full one. */
        public String label() {
            return shortName != null && !shortName.isBlank() ? shortName : name;
        }
    }

    /** {@code GET /api/internal/notify/journal/pending?since=}. */
    @JsonIgnoreProperties(ignoreUnknown = true)
    public record PendingPairs(Instant since, Instant asOf, List<PendingPair> pairs) {

        public PendingPairs {
            pairs = pairs == null ? List.of() : List.copyOf(pairs);
        }
    }

    /** One column of an ended pair without any cell; {@code subgroupNumber} 0 = the whole group. */
    @JsonIgnoreProperties(ignoreUnknown = true)
    public record PendingPair(UUID columnId, UUID gradebookId, LocalDate date, int pair, Instant startsAt,
                              Instant endsAt, int subgroupNumber, boolean fromChange, Group group,
                              Discipline discipline, PendingTeacher teacher) {
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    public record PendingTeacher(UUID id, UUID accountId) {
    }

    /** {@code GET /api/internal/notify/curator/digests?date=&alertsOnly=}. */
    @JsonIgnoreProperties(ignoreUnknown = true)
    public record CuratorDigests(LocalDate date, Instant asOf, boolean alertsOnly, List<GroupDigest> groups) {

        public CuratorDigests {
            groups = groups == null ? List.of() : List.copyOf(groups);
        }
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    public record GroupDigest(Group group, Curator curator, DayAbsences absences, DayGrades grades,
                              List<CuratorAlert> alerts) {

        public GroupDigest {
            absences = absences == null ? new DayAbsences(0, 0, 0, List.of()) : absences;
            grades = grades == null ? new DayGrades(0, 0, List.of()) : grades;
            alerts = alerts == null ? List.of() : List.copyOf(alerts);
        }

        /** Nothing happened that day (DEC-20: no summary on empty days). */
        public boolean emptyDay() {
            return absences.students() == 0 && grades.count() == 0 && alerts.isEmpty();
        }
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    public record Curator(UUID teacherId, UUID accountId) {
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    public record Student(UUID id, String shortName) {
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    public record DayAbsences(int students, int hours, int unexcusedHours, List<StudentDay> rows) {

        public DayAbsences {
            rows = rows == null ? List.of() : List.copyOf(rows);
        }
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    public record StudentDay(Student student, int pairs, int hours, int unexcusedHours) {
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    public record DayGrades(int count, int unsatisfactory, List<StudentGrades> rows) {

        public DayGrades {
            rows = rows == null ? List.of() : List.copyOf(rows);
        }
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    public record StudentGrades(Student student, int unsatisfactory) {
    }

    /** {@code level}: WARN or CRITICAL; {@code period}: SEMESTER or YYYY-MM. */
    @JsonIgnoreProperties(ignoreUnknown = true)
    public record CuratorAlert(UUID id, Student student, String kind, String level, int threshold, String period,
                               int measuredHours, Instant raisedAt) {

        public boolean critical() {
            return "CRITICAL".equals(level);
        }
    }
}
