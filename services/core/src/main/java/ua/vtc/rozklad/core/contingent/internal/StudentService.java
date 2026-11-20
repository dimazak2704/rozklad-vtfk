package ua.vtc.rozklad.core.contingent.internal;

import static ua.vtc.rozklad.core.shared.persistence.EntityGuards.checkVersion;
import static ua.vtc.rozklad.core.shared.persistence.EntityGuards.deleteOrConflict;

import java.time.Clock;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.function.Function;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Sort;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import ua.vtc.rozklad.core.catalog.CatalogQueries;
import ua.vtc.rozklad.core.catalog.CatalogText;
import ua.vtc.rozklad.core.catalog.GroupInfo;
import ua.vtc.rozklad.core.catalog.GroupRef;
import ua.vtc.rozklad.core.contingent.MembershipReason;
import ua.vtc.rozklad.core.contingent.MembershipSpan;
import ua.vtc.rozklad.core.contingent.Student;
import ua.vtc.rozklad.core.contingent.StudentFunding;
import ua.vtc.rozklad.core.contingent.StudentFundingRepository;
import ua.vtc.rozklad.core.contingent.StudentMembership;
import ua.vtc.rozklad.core.contingent.StudentMembershipRepository;
import ua.vtc.rozklad.core.contingent.StudentRef;
import ua.vtc.rozklad.core.contingent.StudentRepository;
import ua.vtc.rozklad.core.contingent.internal.StudentDtos.FundingRequest;
import ua.vtc.rozklad.core.contingent.internal.StudentDtos.GroupStudentDto;
import ua.vtc.rozklad.core.contingent.internal.StudentDtos.GroupStudentRequest;
import ua.vtc.rozklad.core.contingent.internal.StudentDtos.MembershipChangeRequest;
import ua.vtc.rozklad.core.contingent.internal.StudentDtos.StudentDetailDto;
import ua.vtc.rozklad.core.contingent.internal.StudentDtos.StudentDto;
import ua.vtc.rozklad.core.contingent.internal.StudentDtos.StudentRequest;
import ua.vtc.rozklad.core.shared.error.BusinessRuleException;
import ua.vtc.rozklad.core.shared.error.FieldErrors;
import ua.vtc.rozklad.core.shared.error.NotFoundException;
import ua.vtc.rozklad.core.shared.persistence.Specs;
import ua.vtc.rozklad.core.shared.web.PageQuery;
import ua.vtc.rozklad.core.shared.web.PageResponse;

/**
 * Students: CRUD, the roster of a group on a date, membership changes and dated funding. Every write to the
 * history takes the student's row lock first ({@code StudentRepository.lockById}), so spans never overlap.
 */
@Service
@Transactional(readOnly = true)
public class StudentService {

    private static final Map<String, String> SORTABLE = Map.of("lastName", "lastName", "firstName", "firstName",
            "recordBookNo", "recordBookNo", "createdAt", "createdAt");
    private static final Sort DEFAULT_SORT = Sort.by("lastName", "firstName", "middleName", "id");

    private final StudentRepository students;
    private final StudentMembershipRepository memberships;
    private final StudentFundingRepository fundings;
    private final StudentViews views;
    private final CatalogQueries catalog;
    private final Clock clock;

    public StudentService(StudentRepository students, StudentMembershipRepository memberships,
                          StudentFundingRepository fundings, StudentViews views, CatalogQueries catalog, Clock clock) {
        this.students = students;
        this.memberships = memberships;
        this.fundings = fundings;
        this.views = views;
        this.catalog = catalog;
        this.clock = clock;
    }

    /** {@code q} matches surname, first name, record book number or e-mail; state on {@code on} (today by default). */
    public PageResponse<StudentDto> list(String q, LocalDate on, PageQuery page) {
        Page<Student> found = students.findAll(
                Specs.containsIgnoreCase(q, "lastName", "firstName", "recordBookNo", "email"),
                page.toPageable(SORTABLE, DEFAULT_SORT));
        List<StudentDto> dtos = views.dtos(found.getContent(), date(on));
        return new PageResponse<>(dtos, found.getNumber(), found.getSize(), found.getTotalElements());
    }

    public StudentDetailDto get(UUID id, LocalDate on) {
        return views.detail(find(id), date(on));
    }

    @Transactional
    public StudentDetailDto create(StudentRequest request) {
        Student student = new Student(CatalogText.clean(request.lastName()), CatalogText.clean(request.firstName()),
                blankToNull(request.middleName()));
        copy(student, request);
        students.saveAndFlush(student);
        return views.detail(student, today());
    }

    @Transactional
    public StudentDetailDto update(UUID id, StudentRequest request) {
        Student student = find(id);
        checkVersion(student, request.version());
        student.setName(CatalogText.clean(request.lastName()), CatalogText.clean(request.firstName()),
                blankToNull(request.middleName()));
        copy(student, request);
        students.flush();
        return views.detail(student, today());
    }

    /** History, funding and subgroups go with the student; later modules' references (grades) make it a 409. */
    @Transactional
    public void delete(UUID id) {
        Student student = find(id);
        deleteOrConflict(students, student, () -> "Студента %s не можна видалити: на нього посилаються інші дані."
                .formatted(student.ref().shortName()));
    }

    /** Members of the group on the date (today by default), in roster order. */
    public List<GroupStudentDto> roster(UUID groupId, LocalDate on) {
        GroupInfo group = group(groupId);
        LocalDate date = date(on);
        List<Student> members = new ArrayList<>(students.findAllInGroupOn(groupId, date));
        members.sort(Comparator.comparing(Student::ref, StudentRef.ROSTER_ORDER));
        List<StudentDto> dtos = views.dtos(members, date);
        Map<UUID, StudentMembership> spans = new HashMap<>();
        if (!members.isEmpty()) {
            memberships.findAllInGroupBetween(groupId, date, date).forEach(span -> spans.put(span.getStudentId(), span));
        }
        Map<UUID, GroupRef> groups = Map.of(groupId, group.ref());
        return dtos.stream()
                .map(dto -> new GroupStudentDto(dto, StudentViews.membership(spans.get(dto.id()), groups)))
                .toList();
    }

    /** A new student enrolled in the group from {@code enrolledOn} (with the funding from that date). */
    @Transactional
    public StudentDetailDto createInGroup(UUID groupId, GroupStudentRequest request) {
        group(groupId);
        Student student = new Student(CatalogText.clean(request.lastName()), CatalogText.clean(request.firstName()),
                blankToNull(request.middleName()));
        copy(student, request.student());
        students.saveAndFlush(student);
        memberships.save(new StudentMembership(student.getId(), groupId, request.enrolledOn(),
                MembershipReason.ENROLL, blankToNull(request.orderRef())));
        if (request.funding() != null) {
            fundings.save(new StudentFunding(student.getId(), request.funding(), request.enrolledOn()));
        }
        memberships.flush();
        return views.detail(student, today());
    }

    /** Зарахування, переведення, академвідпустка, відрахування, поновлення (rules in {@link MembershipRules}). */
    @Transactional
    public StudentDetailDto changeMembership(UUID id, MembershipChangeRequest request) {
        boolean needsGroup = request.action() == MembershipAction.ENROLL || request.action() == MembershipAction.TRANSFER
                || request.action() == MembershipAction.RETURN;
        if (needsGroup && request.groupId() == null) {
            new FieldErrors().add("groupId", "Оберіть групу.").throwIfAny();
        }
        if (needsGroup && catalog.group(request.groupId()).isEmpty()) {
            new FieldErrors().add("groupId", "Групу не знайдено.").throwIfAny();
        }
        Student student = lock(id);
        List<StudentMembership> stored = memberships.findAllByStudentIdOrderByValidFrom(id);
        record(student, stored, request.action(), request.groupId(), request.date(), blankToNull(request.orderRef()));
        memberships.flush();
        return views.detail(student, today());
    }

    /**
     * Applies a membership change to locked {@code stored} spans of the student (also used by the paste).
     *
     * @throws BusinessRuleException (422) when the change contradicts the history
     */
    StudentMembership record(Student student, List<StudentMembership> stored, MembershipAction action, UUID groupId,
                             LocalDate date, String orderRef) {
        List<MembershipSpan> spans = StudentViews.spans(stored);
        Function<UUID, String> codes = groupCodes(spans, groupId);
        MembershipRules.Plan plan = MembershipRules.plan(spans, action, groupId, date, codes);
        if (MembershipRules.overlapping(MembershipRules.apply(spans, plan))) {
            throw new BusinessRuleException(MembershipRules.OVERLAP, "Періоди навчання студента перетинаються.");
        }
        String carriedEndOrder = null;
        if (plan.close() != null) {
            StudentMembership closing = stored.stream().filter(span -> span.getId().equals(plan.close().id()))
                    .findFirst().orElseThrow();
            carriedEndOrder = closing.getEndOrderRef();
            closing.close(plan.closeTo(), plan.endReason(), orderRef);
        }
        if (plan.open() == null) {
            return null;
        }
        StudentMembership opened = new StudentMembership(student.getId(), plan.open().groupId(),
                plan.open().validFrom(), plan.open().reason(), orderRef);
        if (plan.open().validTo() != null) {
            // переведення переносить уже оформлене закінчення (і його наказ) на новий період
            opened.close(plan.open().validTo(), plan.open().endReason(), carriedEndOrder);
        }
        // закритий період спершу пишемо в базу, щоб CHECK і порядок вставок не залежали від flush Hibernate
        memberships.flush();
        return memberships.save(opened);
    }

    /** Funding from the date; a record on the same date is replaced. */
    @Transactional
    public StudentDetailDto setFunding(UUID id, FundingRequest request) {
        Student student = lock(id);
        Optional<StudentFunding> sameDay = fundings.findAllByStudentIdOrderByValidFrom(id).stream()
                .filter(record -> record.getValidFrom().equals(request.validFrom()))
                .findFirst();
        if (sameDay.isPresent()) {
            sameDay.get().setFunding(request.funding());
        } else {
            fundings.save(new StudentFunding(id, request.funding(), request.validFrom()));
        }
        fundings.flush();
        return views.detail(student, today());
    }

    @Transactional
    public StudentDetailDto deleteFunding(UUID id, UUID fundingId) {
        Student student = lock(id);
        StudentFunding record = fundings.findById(fundingId)
                .filter(found -> found.getStudentId().equals(id))
                .orElseThrow(() -> NotFoundException.of("Запис про фінансування", fundingId));
        fundings.delete(record);
        fundings.flush();
        return views.detail(student, today());
    }

    Student find(UUID id) {
        return students.findById(id).orElseThrow(() -> NotFoundException.of("Студента", id));
    }

    Student lock(UUID id) {
        return students.lockById(id).orElseThrow(() -> NotFoundException.of("Студента", id));
    }

    GroupInfo group(UUID groupId) {
        return catalog.group(groupId).orElseThrow(() -> NotFoundException.of("Групу", groupId));
    }

    private Function<UUID, String> groupCodes(List<MembershipSpan> spans, UUID groupId) {
        List<UUID> ids = new ArrayList<>(spans.stream().map(MembershipSpan::groupId).toList());
        if (groupId != null) {
            ids.add(groupId);
        }
        Map<UUID, GroupRef> refs = catalog.groupRefs(ids);
        return id -> Optional.ofNullable(refs.get(id)).map(GroupRef::code).orElse("?");
    }

    private void copy(Student student, StudentRequest request) {
        String recordBook = blankToNull(request.recordBookNo());
        String email = blankToNull(request.email());
        FieldErrors errors = new FieldErrors();
        if (recordBook != null) {
            students.findByRecordBookNo(recordBook).filter(other -> !other.equals(student)).ifPresent(other ->
                    errors.add("recordBookNo", "Цей номер залікової книжки вже має студент %s"
                            .formatted(other.ref().shortName())));
        }
        if (email != null) {
            students.findByEmailIgnoreCase(email).filter(other -> !other.equals(student)).ifPresent(other ->
                    errors.add("email", "Цей e-mail уже має студент %s".formatted(other.ref().shortName())));
        }
        errors.throwIfAny();
        student.setRecordBookNo(recordBook);
        student.setEmail(email);
        student.setNote(blankToNull(request.note()));
        if (request.needsReview() != null) {
            student.setNeedsReview(request.needsReview());
        }
    }

    private LocalDate date(LocalDate on) {
        return on == null ? today() : on;
    }

    private LocalDate today() {
        return LocalDate.now(clock);
    }

    static String blankToNull(String value) {
        String cleaned = CatalogText.clean(value);
        return cleaned == null || cleaned.isEmpty() ? null : cleaned;
    }
}
