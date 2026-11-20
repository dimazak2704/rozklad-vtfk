package ua.vtc.rozklad.core.contingent.internal;

import java.time.LocalDate;
import java.util.Collection;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.OptionalInt;
import java.util.Set;
import java.util.UUID;
import java.util.function.Function;
import java.util.stream.Collectors;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import ua.vtc.rozklad.core.calendar.CalendarQueries;
import ua.vtc.rozklad.core.calendar.SemesterInfo;
import ua.vtc.rozklad.core.contingent.ContingentQueries;
import ua.vtc.rozklad.core.contingent.GroupMember;
import ua.vtc.rozklad.core.contingent.Student;
import ua.vtc.rozklad.core.contingent.StudentMembership;
import ua.vtc.rozklad.core.contingent.StudentMembershipRepository;
import ua.vtc.rozklad.core.contingent.StudentRef;
import ua.vtc.rozklad.core.contingent.StudentRepository;
import ua.vtc.rozklad.core.contingent.StudentStatus;
import ua.vtc.rozklad.core.contingent.StudentSubgroup;
import ua.vtc.rozklad.core.contingent.StudentSubgroupRepository;
import ua.vtc.rozklad.core.contingent.SubgroupSpan;
import ua.vtc.rozklad.core.contingent.Subgroups;

@Service
@Transactional(readOnly = true)
class ContingentQueryService implements ContingentQueries {

    private final StudentRepository students;
    private final StudentMembershipRepository memberships;
    private final StudentSubgroupRepository subgroups;
    private final CalendarQueries calendar;

    ContingentQueryService(StudentRepository students, StudentMembershipRepository memberships,
                           StudentSubgroupRepository subgroups, CalendarQueries calendar) {
        this.students = students;
        this.memberships = memberships;
        this.subgroups = subgroups;
        this.calendar = calendar;
    }

    @Override
    public Map<UUID, StudentRef> studentRefs(Collection<UUID> ids) {
        if (ids.isEmpty()) {
            return Map.of();
        }
        return students.findAllById(Set.copyOf(ids)).stream().map(Student::ref)
                .collect(Collectors.toUnmodifiableMap(StudentRef::id, Function.identity()));
    }

    @Override
    public Optional<StudentRef> studentByAccount(UUID accountId) {
        return students.findByAccountId(accountId).map(Student::ref);
    }

    @Override
    public List<StudentRef> studentsOn(UUID groupId, LocalDate date) {
        return students.findAllInGroupOn(groupId, date).stream().map(Student::ref)
                .sorted(StudentRef.ROSTER_ORDER).toList();
    }

    @Override
    public List<GroupMember> members(UUID groupId, LocalDate from, LocalDate to) {
        if (to.isBefore(from)) {
            throw new IllegalArgumentException("to must not be before from");
        }
        // одним запитом: періоди разом зі студентами (журнал читає склад групи в межах бюджету запитів)
        return memberships.findAllInGroupBetweenWithStudents(groupId, from, to).stream()
                .map(row -> {
                    StudentMembership span = (StudentMembership) row[0];
                    return new GroupMember(((Student) row[1]).ref(), span.getValidFrom(), span.getValidTo());
                })
                .sorted(Comparator.comparing(GroupMember::student, StudentRef.ROSTER_ORDER)
                        .thenComparing(GroupMember::from))
                .toList();
    }

    @Override
    public Map<UUID, Integer> memberCounts(Collection<UUID> groupIds, LocalDate from, LocalDate to) {
        if (groupIds.isEmpty()) {
            return Map.of();
        }
        return memberships.countStudentsByGroup(Set.copyOf(groupIds), from, to).stream()
                .collect(Collectors.toUnmodifiableMap(row -> (UUID) row[0], row -> ((Number) row[1]).intValue()));
    }

    @Override
    public StudentStatus statusOn(UUID studentId, LocalDate date) {
        return MembershipRules.statusOn(StudentViews.spans(memberships.findAllByStudentIdOrderByValidFrom(studentId)),
                date);
    }

    @Override
    public Map<UUID, StudentStatus> statusesOn(Collection<UUID> studentIds, LocalDate date) {
        if (studentIds.isEmpty()) {
            return Map.of();
        }
        Map<UUID, List<StudentMembership>> byStudent = memberships
                .findAllByStudentIdInOrderByValidFrom(Set.copyOf(studentIds)).stream()
                .collect(Collectors.groupingBy(StudentMembership::getStudentId));
        Map<UUID, StudentStatus> statuses = new HashMap<>();
        for (UUID studentId : studentIds) {
            statuses.put(studentId, MembershipRules.statusOn(
                    StudentViews.spans(byStudent.getOrDefault(studentId, List.of())), date));
        }
        return statuses;
    }

    @Override
    public OptionalInt subgroupOf(UUID studentId, UUID groupId, UUID disciplineId, LocalDate date) {
        Optional<SemesterInfo> semester = calendar.semesterOn(date);
        if (semester.isEmpty()) {
            return OptionalInt.empty();
        }
        List<SubgroupSpan> spans = subgroups
                .findAllBySemesterIdAndStudentIdAndGroupIdOrderByValidFrom(semester.get().id(), studentId, groupId)
                .stream().map(StudentSubgroup::span).toList();
        return Subgroups.resolve(spans, studentId, disciplineId, date);
    }

    @Override
    public List<SubgroupSpan> subgroupAssignments(UUID semesterId, UUID groupId) {
        return subgroups.findAllBySemesterIdAndGroupIdOrderByValidFrom(semesterId, groupId).stream()
                .map(StudentSubgroup::span).toList();
    }

    @Override
    public List<StudentRef> cohort(UUID groupId, UUID disciplineId, int subgroupNumber, LocalDate date) {
        if (subgroupNumber < 0) {
            throw new IllegalArgumentException("subgroup number must be >= 0");
        }
        List<StudentRef> members = studentsOn(groupId, date);
        if (subgroupNumber == 0 || members.isEmpty()) {
            return members;
        }
        Optional<SemesterInfo> semester = calendar.semesterOn(date);
        if (semester.isEmpty()) {
            return List.of();
        }
        List<SubgroupSpan> spans = subgroupAssignments(semester.get().id(), groupId);
        return members.stream()
                .filter(student -> Subgroups.resolve(spans, student.id(), disciplineId, date)
                        .equals(OptionalInt.of(subgroupNumber)))
                .toList();
    }
}
