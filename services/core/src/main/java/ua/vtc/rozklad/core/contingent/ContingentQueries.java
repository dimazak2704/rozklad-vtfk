package ua.vtc.rozklad.core.contingent;

import java.time.LocalDate;
import java.util.Collection;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.OptionalInt;
import java.util.UUID;

/**
 * Read API of the contingent for other modules (the journal). Lists are in roster order
 * ({@link StudentRef#ROSTER_ORDER}); dates are inclusive.
 */
public interface ContingentQueries {

    /** Batch lookup for DTOs; an unknown id is absent from the map. */
    Map<UUID, StudentRef> studentRefs(Collection<UUID> ids);

    /**
     * The student linked to the sign-in account ({@code student.account_id}), whatever their status; empty when no
     * student is. One indexed query.
     */
    Optional<StudentRef> studentByAccount(UUID accountId);

    /** Students in the group on the date. */
    List<StudentRef> studentsOn(UUID groupId, LocalDate date);

    /**
     * Every membership span in the group that shares a day with {@code [from, to]}, not clipped to the range:
     * a student who left mid-range is listed with their last day, one who came back appears once per span.
     */
    List<GroupMember> members(UUID groupId, LocalDate from, LocalDate to);

    /**
     * Number of distinct students with a span in each group sharing a day with {@code [from, to]}; a group without
     * any is absent. One query.
     */
    Map<UUID, Integer> memberCounts(Collection<UUID> groupIds, LocalDate from, LocalDate to);

    /** Status on the date, derived from the membership history ({@link StudentStatus}). */
    StudentStatus statusOn(UUID studentId, LocalDate date);

    /** {@link #statusOn} of several students with one query; an unknown id is {@code NOT_ENROLLED}. */
    Map<UUID, StudentStatus> statusesOn(Collection<UUID> studentIds, LocalDate date);

    /**
     * Subgroup of the student in the group for the discipline on the date: the assignment for the discipline,
     * otherwise the default one; empty outside every semester or when nothing is assigned.
     */
    OptionalInt subgroupOf(UUID studentId, UUID groupId, UUID disciplineId, LocalDate date);

    /** Every subgroup assignment of the group in the semester (history included), for {@link Subgroups#resolve}. */
    List<SubgroupSpan> subgroupAssignments(UUID semesterId, UUID groupId);

    /**
     * Students of the group on the date who belong to the cohort: {@code subgroupNumber} 0 = the whole group,
     * k ≥ 1 = those whose subgroup for the discipline on that date is k.
     */
    List<StudentRef> cohort(UUID groupId, UUID disciplineId, int subgroupNumber, LocalDate date);
}
