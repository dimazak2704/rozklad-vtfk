package ua.vtc.rozklad.core.contingent.internal;

import java.time.LocalDate;
import java.util.Collection;
import java.util.Comparator;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;
import org.springframework.stereotype.Component;
import ua.vtc.rozklad.core.catalog.CatalogQueries;
import ua.vtc.rozklad.core.catalog.DisciplineRef;
import ua.vtc.rozklad.core.catalog.GroupRef;
import ua.vtc.rozklad.core.contingent.Funding;
import ua.vtc.rozklad.core.contingent.MembershipSpan;
import ua.vtc.rozklad.core.contingent.Student;
import ua.vtc.rozklad.core.contingent.StudentFunding;
import ua.vtc.rozklad.core.contingent.StudentFundingRepository;
import ua.vtc.rozklad.core.contingent.StudentMembership;
import ua.vtc.rozklad.core.contingent.StudentMembershipRepository;
import ua.vtc.rozklad.core.contingent.StudentRef;
import ua.vtc.rozklad.core.contingent.StudentSubgroup;
import ua.vtc.rozklad.core.contingent.StudentSubgroupRepository;
import ua.vtc.rozklad.core.contingent.internal.StudentDtos.FundingDto;
import ua.vtc.rozklad.core.contingent.internal.StudentDtos.MembershipDto;
import ua.vtc.rozklad.core.contingent.internal.StudentDtos.StudentDetailDto;
import ua.vtc.rozklad.core.contingent.internal.StudentDtos.StudentDto;
import ua.vtc.rozklad.core.contingent.internal.StudentDtos.SubgroupAssignmentDto;

/** Maps students to DTOs with batch lookups: a page of students costs a constant number of queries. */
@Component
class StudentViews {

    private final StudentMembershipRepository memberships;
    private final StudentFundingRepository fundings;
    private final StudentSubgroupRepository subgroups;
    private final CatalogQueries catalog;

    StudentViews(StudentMembershipRepository memberships, StudentFundingRepository fundings,
                 StudentSubgroupRepository subgroups, CatalogQueries catalog) {
        this.memberships = memberships;
        this.fundings = fundings;
        this.subgroups = subgroups;
        this.catalog = catalog;
    }

    List<StudentDto> dtos(List<Student> students, LocalDate on) {
        if (students.isEmpty()) {
            return List.of();
        }
        Set<UUID> ids = students.stream().map(Student::getId).collect(Collectors.toSet());
        Map<UUID, List<StudentMembership>> spansByStudent = memberships.findAllByStudentIdInOrderByValidFrom(ids)
                .stream().collect(Collectors.groupingBy(StudentMembership::getStudentId));
        Map<UUID, List<StudentFunding>> fundingByStudent = fundings.findAllByStudentIdInOrderByValidFrom(ids)
                .stream().collect(Collectors.groupingBy(StudentFunding::getStudentId));
        Map<UUID, GroupRef> groups = catalog.groupRefs(spansByStudent.values().stream().flatMap(List::stream)
                .map(StudentMembership::getGroupId).collect(Collectors.toSet()));
        return students.stream()
                .map(student -> dto(student, spansByStudent.getOrDefault(student.getId(), List.of()),
                        fundingByStudent.getOrDefault(student.getId(), List.of()), groups, on))
                .toList();
    }

    StudentDetailDto detail(Student student, LocalDate on) {
        List<StudentMembership> spans = memberships.findAllByStudentIdOrderByValidFrom(student.getId());
        List<StudentFunding> funding = fundings.findAllByStudentIdOrderByValidFrom(student.getId());
        List<StudentSubgroup> assignments = subgroups.findAllByStudentIdOrderByValidFrom(student.getId());
        Set<UUID> groupIds = new HashSet<>();
        spans.forEach(span -> groupIds.add(span.getGroupId()));
        assignments.forEach(row -> groupIds.add(row.getGroupId()));
        Map<UUID, GroupRef> groups = catalog.groupRefs(groupIds);
        return new StudentDetailDto(dto(student, spans, funding, groups, on),
                spans.stream().map(span -> membership(span, groups)).toList(),
                funding.stream().map(StudentViews::funding).toList(),
                assignments(assignments, groups));
    }

    List<SubgroupAssignmentDto> assignments(List<StudentSubgroup> rows, Map<UUID, GroupRef> groups) {
        Map<UUID, DisciplineRef> disciplines = catalog.disciplineRefs(rows.stream()
                .map(StudentSubgroup::getDisciplineId).filter(Objects::nonNull).collect(Collectors.toSet()));
        return rows.stream()
                .sorted(Comparator.comparing(StudentSubgroup::getValidFrom)
                        .thenComparing(row -> row.getDisciplineId() == null ? "" : row.getDisciplineId().toString()))
                .map(row -> new SubgroupAssignmentDto(row.getId(), row.getStudentId(), row.getSemesterId(),
                        groups.get(row.getGroupId()),
                        row.getDisciplineId() == null ? null : disciplines.get(row.getDisciplineId()),
                        row.getSubgroupNumber(), row.getValidFrom(), row.getValidTo()))
                .toList();
    }

    Map<UUID, GroupRef> groupRefs(Collection<UUID> ids) {
        return catalog.groupRefs(ids);
    }

    static MembershipDto membership(StudentMembership span, Map<UUID, GroupRef> groups) {
        return new MembershipDto(span.getId(), groups.get(span.getGroupId()), span.getValidFrom(), span.getValidTo(),
                span.getReason(), span.getEndReason(), span.getOrderRef(), span.getEndOrderRef());
    }

    static FundingDto funding(StudentFunding funding) {
        return new FundingDto(funding.getId(), funding.getFunding(), funding.getValidFrom());
    }

    /** The funding in effect on the date: the latest record from that date or earlier. */
    static Funding fundingOn(List<StudentFunding> records, LocalDate date) {
        return records.stream()
                .filter(record -> !record.getValidFrom().isAfter(date))
                .max(Comparator.comparing(StudentFunding::getValidFrom))
                .map(StudentFunding::getFunding)
                .orElse(null);
    }

    static List<MembershipSpan> spans(List<StudentMembership> memberships) {
        return memberships.stream().map(StudentMembership::span).toList();
    }

    private static StudentDto dto(Student student, List<StudentMembership> spans, List<StudentFunding> funding,
                                  Map<UUID, GroupRef> groups, LocalDate on) {
        StudentRef ref = student.ref();
        GroupRef group = spans.stream().filter(span -> span.covers(on)).findFirst()
                .map(span -> groups.get(span.getGroupId())).orElse(null);
        return new StudentDto(student.getId(), student.getLastName(), student.getFirstName(),
                student.getMiddleName(), ref.fullName(), ref.shortName(), student.getRecordBookNo(),
                student.getEmail(), student.isNeedsReview(), student.getNote(),
                MembershipRules.statusOn(spans(spans), on), group, fundingOn(funding, on), student.getAccountId(),
                student.getVersion());
    }
}
