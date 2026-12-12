package ua.vtc.rozklad.core.cabinet.internal.schedule;

import java.time.LocalDate;
import java.util.List;
import java.util.Objects;
import java.util.Optional;
import java.util.OptionalInt;
import java.util.UUID;
import ua.vtc.rozklad.core.contingent.SubgroupSpan;
import ua.vtc.rozklad.core.contingent.Subgroups;

/**
 * Where one student studies over a date range: the group spans and the subgroup assignments (each tied to the group
 * it was made in and clipped to its semester). Pure: {@link StudentTimelineReader} loads it with one statement.
 */
public record StudentTimeline(UUID studentId, List<GroupSpan> groups, List<GroupSubgroupSpan> subgroups) {

    public StudentTimeline {
        Objects.requireNonNull(studentId, "studentId");
        groups = List.copyOf(groups);
        subgroups = List.copyOf(subgroups);
    }

    /** The group the student is in on the date; empty on leave, after expulsion or before enrolment. */
    public Optional<GroupSpan> groupOn(LocalDate date) {
        return groups.stream().filter(span -> span.covers(date)).findFirst();
    }

    /** Distinct groups of the range, in order of their first span. */
    public List<UUID> groupIds() {
        return groups.stream().map(GroupSpan::groupId).distinct().toList();
    }

    /**
     * The student's subgroup for the discipline on the date in the group: the discipline's own assignment wins over
     * the default one ({@link Subgroups#resolve}); empty when nothing covers the date.
     */
    public OptionalInt subgroupOn(UUID groupId, UUID disciplineId, LocalDate date) {
        List<SubgroupSpan> spans = subgroups.stream()
                .filter(span -> span.groupId().equals(groupId))
                .map(span -> new SubgroupSpan(studentId, span.disciplineId(), span.number(), span.from(), span.to()))
                .toList();
        return Subgroups.resolve(spans, studentId, disciplineId, date);
    }

    /** A span of studies in a group, {@code to} {@code null} = still there. */
    public record GroupSpan(UUID groupId, String groupCode, LocalDate from, LocalDate to) {

        public GroupSpan {
            Objects.requireNonNull(groupId, "groupId");
            Objects.requireNonNull(from, "from");
        }

        public boolean covers(LocalDate date) {
            return !date.isBefore(from) && (to == null || !date.isAfter(to));
        }
    }

    /** A subgroup assignment; {@code disciplineId} {@code null} = the default for every split discipline. */
    public record GroupSubgroupSpan(UUID groupId, UUID disciplineId, int number, LocalDate from, LocalDate to) {

        public GroupSubgroupSpan {
            Objects.requireNonNull(groupId, "groupId");
            Objects.requireNonNull(from, "from");
            Objects.requireNonNull(to, "to");
        }
    }
}
