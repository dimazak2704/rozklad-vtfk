package ua.vtc.rozklad.core.contingent.internal;

import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import ua.vtc.rozklad.core.calendar.CalendarQueries;
import ua.vtc.rozklad.core.calendar.SemesterInfo;
import ua.vtc.rozklad.core.catalog.CatalogQueries;
import ua.vtc.rozklad.core.catalog.GroupInfo;
import ua.vtc.rozklad.core.contingent.DisciplineSubgroups;
import ua.vtc.rozklad.core.contingent.Student;
import ua.vtc.rozklad.core.contingent.StudentMembership;
import ua.vtc.rozklad.core.contingent.StudentMembershipRepository;
import ua.vtc.rozklad.core.contingent.StudentRepository;
import ua.vtc.rozklad.core.contingent.StudentSubgroup;
import ua.vtc.rozklad.core.contingent.StudentSubgroupRepository;
import ua.vtc.rozklad.core.contingent.internal.StudentDtos.SubgroupAssignmentDto;
import ua.vtc.rozklad.core.contingent.internal.StudentDtos.SubgroupAssignmentItem;
import ua.vtc.rozklad.core.contingent.internal.StudentDtos.SubgroupAssignmentRequest;
import ua.vtc.rozklad.core.shared.error.FieldErrors;
import ua.vtc.rozklad.core.shared.error.NotFoundException;
import ua.vtc.rozklad.core.shared.text.UkrainianText;

/**
 * Subgroups of a group's students in a semester (phase 1 design §11.1): history is kept, a change from a date closes the
 * row in effect and opens a new one ({@link SubgroupTimeline}).
 */
@Service
@Transactional(readOnly = true)
public class SubgroupAssignmentService implements DisciplineSubgroups {

    private final StudentRepository students;
    private final StudentMembershipRepository memberships;
    private final StudentSubgroupRepository subgroups;
    private final StudentViews views;
    private final CatalogQueries catalog;
    private final CalendarQueries calendar;

    public SubgroupAssignmentService(StudentRepository students, StudentMembershipRepository memberships,
                                     StudentSubgroupRepository subgroups, StudentViews views, CatalogQueries catalog,
                                     CalendarQueries calendar) {
        this.students = students;
        this.memberships = memberships;
        this.subgroups = subgroups;
        this.views = views;
        this.catalog = catalog;
        this.calendar = calendar;
    }

    public List<SubgroupAssignmentDto> list(UUID groupId, UUID semesterId) {
        GroupInfo group = group(groupId);
        semester(semesterId);
        return views.assignments(subgroups.findAllBySemesterIdAndGroupIdOrderByValidFrom(semesterId, groupId),
                Map.of(groupId, group.ref()));
    }

    @Override
    public List<Row> rows(UUID semesterId, UUID groupId, UUID disciplineId) {
        return disciplineRows(subgroups.findAllBySemesterIdAndGroupIdOrderByValidFrom(semesterId, groupId),
                disciplineId);
    }

    @Override
    @Transactional
    public List<Row> assign(UUID semesterId, UUID groupId, UUID disciplineId, LocalDate from, List<Item> items) {
        Objects.requireNonNull(disciplineId, "disciplineId");
        assign(groupId, semesterId, new SubgroupAssignmentRequest(from, items.stream()
                .map(item -> new SubgroupAssignmentItem(item.studentId(), disciplineId, item.subgroupNumber()))
                .toList()));
        return rows(semesterId, groupId, disciplineId);
    }

    /** The discipline's rows; for a student without any, the default rows. */
    private static List<Row> disciplineRows(List<StudentSubgroup> all, UUID disciplineId) {
        Set<UUID> withOwn = all.stream().filter(row -> disciplineId.equals(row.getDisciplineId()))
                .map(StudentSubgroup::getStudentId).collect(Collectors.toSet());
        return all.stream()
                .filter(row -> disciplineId.equals(row.getDisciplineId())
                        || row.getDisciplineId() == null && !withOwn.contains(row.getStudentId()))
                .sorted(Comparator.comparing(StudentSubgroup::getStudentId)
                        .thenComparing(StudentSubgroup::getValidFrom))
                .map(row -> new Row(row.getId(), row.getStudentId(), row.getDisciplineId(), row.getSubgroupNumber(),
                        row.getValidFrom(), row.getValidTo()))
                .toList();
    }

    @Transactional
    public List<SubgroupAssignmentDto> assign(UUID groupId, UUID semesterId, SubgroupAssignmentRequest request) {
        GroupInfo group = group(groupId);
        SemesterInfo semester = semester(semesterId);
        LocalDate from = request.from() == null ? semester.startsOn() : request.from();
        FieldErrors errors = new FieldErrors();
        if (!semester.contains(from)) {
            errors.add("from", "Дата має бути в межах семестру (%s – %s).".formatted(
                    UkrainianText.date(semester.startsOn()), UkrainianText.date(semester.endsOn())));
            errors.throwIfAny();
        }
        List<SubgroupAssignmentItem> items = request.items();
        Set<UUID> studentIds = items.stream().map(SubgroupAssignmentItem::studentId).collect(Collectors.toSet());
        Set<UUID> disciplineIds = items.stream().map(SubgroupAssignmentItem::disciplineId).filter(Objects::nonNull)
                .collect(Collectors.toSet());
        Set<UUID> knownDisciplines = catalog.disciplineRefs(disciplineIds).keySet();
        // студенти блокуються в порядку id, тож дві паралельні зміни не дійдуть до взаємного блокування
        Map<UUID, Student> locked = students.lockAllById(studentIds).stream()
                .collect(Collectors.toMap(Student::getId, student -> student));
        Map<UUID, List<StudentMembership>> spans = memberships.findAllByStudentIdInOrderByValidFrom(studentIds).stream()
                .collect(Collectors.groupingBy(StudentMembership::getStudentId));
        Set<String> seen = new HashSet<>();
        for (int i = 0; i < items.size(); i++) {
            SubgroupAssignmentItem item = items.get(i);
            String prefix = "items[%d].".formatted(i);
            if (!locked.containsKey(item.studentId())) {
                errors.add(prefix + "studentId", "Студента не знайдено.");
                continue;
            }
            if (!seen.add(item.studentId() + "|" + item.disciplineId())) {
                errors.add(prefix + "studentId", "Студент із цією дисципліною вже є в запиті.");
            }
            boolean member = spans.getOrDefault(item.studentId(), List.of()).stream()
                    .anyMatch(span -> span.getGroupId().equals(groupId) && span.span().overlaps(from, semester.endsOn()));
            if (!member) {
                errors.add(prefix + "studentId", "Студент не навчається в групі %s у цьому семестрі з %s."
                        .formatted(group.code(), UkrainianText.date(from)));
            }
            if (item.disciplineId() != null && !knownDisciplines.contains(item.disciplineId())) {
                errors.add(prefix + "disciplineId", "Дисципліну не знайдено.");
            }
            if (item.subgroupNumber() != null && !group.subgroups().contains(item.subgroupNumber())) {
                errors.add(prefix + "subgroupNumber", "У групі %s немає підгрупи %d.".formatted(group.code(),
                        item.subgroupNumber()));
            }
        }
        errors.throwIfAny();
        Map<UUID, List<StudentSubgroup>> rows = subgroups
                .findAllBySemesterIdAndGroupIdAndStudentIdInOrderByValidFrom(semesterId, groupId, studentIds).stream()
                .collect(Collectors.groupingBy(StudentSubgroup::getStudentId));
        for (SubgroupAssignmentItem item : items) {
            change(semesterId, groupId, item.studentId(), item.disciplineId(), from, item.subgroupNumber(),
                    rows.getOrDefault(item.studentId(), List.of()));
        }
        subgroups.flush();
        return views.assignments(subgroups.findAllBySemesterIdAndGroupIdOrderByValidFrom(semesterId, groupId),
                Map.of(groupId, group.ref()));
    }

    /**
     * Applies one change to the locked student's rows of the semester and group (rows of other disciplines are
     * ignored). Also used by the paste.
     *
     * @return whether anything changed
     */
    boolean change(UUID semesterId, UUID groupId, UUID studentId, UUID disciplineId, LocalDate from, Integer number,
                   List<StudentSubgroup> studentRows) {
        List<StudentSubgroup> sameKey = studentRows.stream()
                .filter(row -> Objects.equals(row.getDisciplineId(), disciplineId))
                .toList();
        Map<UUID, StudentSubgroup> byId = new HashMap<>();
        List<SubgroupTimeline.Row> timeline = new ArrayList<>();
        for (StudentSubgroup row : sameKey) {
            byId.put(row.getId(), row);
            timeline.add(new SubgroupTimeline.Row(row.getId(), row.getSubgroupNumber(), row.getValidFrom(),
                    row.getValidTo()));
        }
        SubgroupTimeline.Plan plan = SubgroupTimeline.plan(timeline, from, number);
        if (plan.unchanged()) {
            return false;
        }
        plan.delete().forEach(id -> subgroups.delete(byId.get(id)));
        plan.endOn().forEach((id, lastDay) -> byId.get(id).endOn(lastDay));
        // видалення й скорочення йдуть у базу до вставки нового рядка
        subgroups.flush();
        if (plan.insert() != null) {
            subgroups.save(new StudentSubgroup(studentId, semesterId, groupId, disciplineId, plan.insert(), from));
        }
        return true;
    }

    private GroupInfo group(UUID groupId) {
        return catalog.group(groupId).orElseThrow(() -> NotFoundException.of("Групу", groupId));
    }

    private SemesterInfo semester(UUID semesterId) {
        return calendar.semester(semesterId).orElseThrow(() -> NotFoundException.of("Семестр", semesterId));
    }
}
