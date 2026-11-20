package ua.vtc.rozklad.core.contingent.internal;

import java.time.LocalDate;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import ua.vtc.rozklad.core.calendar.CalendarQueries;
import ua.vtc.rozklad.core.calendar.SemesterInfo;
import ua.vtc.rozklad.core.catalog.CatalogQueries;
import ua.vtc.rozklad.core.catalog.CatalogText;
import ua.vtc.rozklad.core.catalog.GroupInfo;
import ua.vtc.rozklad.core.catalog.GroupRef;
import ua.vtc.rozklad.core.contingent.Funding;
import ua.vtc.rozklad.core.contingent.MembershipEndReason;
import ua.vtc.rozklad.core.contingent.MembershipReason;
import ua.vtc.rozklad.core.contingent.MembershipSpan;
import ua.vtc.rozklad.core.contingent.Student;
import ua.vtc.rozklad.core.contingent.StudentFunding;
import ua.vtc.rozklad.core.contingent.StudentFundingRepository;
import ua.vtc.rozklad.core.contingent.StudentMembership;
import ua.vtc.rozklad.core.contingent.StudentMembershipRepository;
import ua.vtc.rozklad.core.contingent.StudentRepository;
import ua.vtc.rozklad.core.contingent.StudentSubgroup;
import ua.vtc.rozklad.core.contingent.StudentSubgroupRepository;
import ua.vtc.rozklad.core.contingent.internal.StudentDtos.BulkAction;
import ua.vtc.rozklad.core.contingent.internal.StudentDtos.BulkErrorDto;
import ua.vtc.rozklad.core.contingent.internal.StudentDtos.BulkRequest;
import ua.vtc.rozklad.core.contingent.internal.StudentDtos.BulkResult;
import ua.vtc.rozklad.core.contingent.internal.StudentDtos.BulkRowDto;
import ua.vtc.rozklad.core.contingent.internal.StudentTsv.Row;
import ua.vtc.rozklad.core.contingent.internal.StudentTsv.RowError;
import ua.vtc.rozklad.core.shared.error.BusinessRuleException;
import ua.vtc.rozklad.core.shared.error.FieldErrors;
import ua.vtc.rozklad.core.shared.text.UkrainianText;

/**
 * Bulk paste of a group's students from Sheets ({@link StudentTsv}). A row matches a stored student by record
 * book number, then e-mail, then the same name in the group on {@code enrolledOn} (a namesake with another record
 * book is a different student); the rest are created. Matched students are enrolled when they do not study on that
 * date and get the pasted record book, e-mail, funding and subgroup. Repeating a paste changes nothing.
 * The dry run reads only; the real run writes all rows or nothing (422 {@code STUDENT_PASTE_INVALID} with
 * {@code rows}).
 */
@Service
@Transactional(readOnly = true)
public class StudentBulkService {

    public static final String PASTE_INVALID = "STUDENT_PASTE_INVALID";

    private final StudentRepository students;
    private final StudentMembershipRepository memberships;
    private final StudentFundingRepository fundings;
    private final StudentSubgroupRepository subgroups;
    private final StudentService studentService;
    private final SubgroupAssignmentService subgroupService;
    private final CatalogQueries catalog;
    private final CalendarQueries calendar;
    private final JdbcTemplate jdbc;

    public StudentBulkService(StudentRepository students, StudentMembershipRepository memberships,
                              StudentFundingRepository fundings, StudentSubgroupRepository subgroups,
                              StudentService studentService, SubgroupAssignmentService subgroupService,
                              CatalogQueries catalog, CalendarQueries calendar, JdbcTemplate jdbc) {
        this.students = students;
        this.memberships = memberships;
        this.fundings = fundings;
        this.subgroups = subgroups;
        this.studentService = studentService;
        this.subgroupService = subgroupService;
        this.catalog = catalog;
        this.calendar = calendar;
        this.jdbc = jdbc;
    }

    /** What the paste would do; nothing is written. */
    public BulkResult preview(BulkRequest request) {
        return run(request, true);
    }

    @Transactional
    public BulkResult apply(BulkRequest request) {
        return run(request, false);
    }

    /** One row after matching: what to write. */
    private static final class Outcome {
        final Row row;
        final List<RowError> errors;
        final List<String> changes = new ArrayList<>();
        Student student;
        boolean created;
        MembershipAction enroll;
        boolean rename;
        String recordBook;
        String email;
        Funding funding;
        Integer subgroup;

        Outcome(Row row) {
            this.row = row;
            this.errors = new ArrayList<>(row.errors());
        }

        BulkAction action() {
            if (!errors.isEmpty()) {
                return BulkAction.ERROR;
            }
            if (created) {
                return BulkAction.CREATE;
            }
            return changes.isEmpty() ? BulkAction.UNCHANGED : BulkAction.UPDATE;
        }
    }

    private BulkResult run(BulkRequest request, boolean dryRun) {
        FieldErrors fieldErrors = new FieldErrors();
        Optional<GroupInfo> found = catalog.group(request.groupId());
        if (found.isEmpty()) {
            fieldErrors.add("groupId", "Групу не знайдено.");
        }
        List<Row> rows = StudentTsv.parse(request.text());
        if (rows.isEmpty()) {
            fieldErrors.add("text", "Вставте хоча б один рядок зі студентом.");
        } else if (rows.size() > StudentTsv.MAX_ROWS) {
            fieldErrors.add("text", "За один раз можна вставити до %d студентів.".formatted(StudentTsv.MAX_ROWS));
        }
        fieldErrors.throwIfAny();
        GroupInfo group = found.orElseThrow();
        LocalDate enrolledOn = request.enrolledOn();
        LocalDate subgroupFrom = null;
        SemesterInfo semester = null;
        if (rows.stream().anyMatch(row -> row.subgroup() != null)) {
            semester = semester(request, fieldErrors);
            if (semester != null) {
                subgroupFrom = enrolledOn.isAfter(semester.startsOn()) ? enrolledOn : semester.startsOn();
            }
        }
        fieldErrors.throwIfAny();
        if (!dryRun) {
            // дві вставки в одну групу одночасно інакше створили б тих самих студентів двічі
            jdbc.queryForList("SELECT pg_advisory_xact_lock(hashtext(?))", "contingent-paste:" + group.id());
        }

        List<Outcome> outcomes = rows.stream().map(Outcome::new).toList();
        match(outcomes, group, enrolledOn);
        outcomes.forEach(outcome -> outcome.created = outcome.student == null);
        Set<UUID> matched = outcomes.stream().filter(outcome -> outcome.student != null)
                .map(outcome -> outcome.student.getId()).collect(Collectors.toSet());
        if (!dryRun && !matched.isEmpty()) {
            students.lockAllById(matched);
        }
        Map<UUID, List<StudentMembership>> spans = matched.isEmpty() ? Map.of()
                : memberships.findAllByStudentIdInOrderByValidFrom(matched).stream()
                .collect(Collectors.groupingBy(StudentMembership::getStudentId));
        Map<UUID, List<StudentFunding>> funding = matched.isEmpty() ? Map.of()
                : fundings.findAllByStudentIdInOrderByValidFrom(matched).stream()
                .collect(Collectors.groupingBy(StudentFunding::getStudentId));
        Map<UUID, List<StudentSubgroup>> assigned = matched.isEmpty() || semester == null ? Map.of()
                : subgroups.findAllBySemesterIdAndGroupIdAndStudentIdInOrderByValidFrom(semester.id(), group.id(),
                        matched).stream().collect(Collectors.groupingBy(StudentSubgroup::getStudentId));
        Map<UUID, GroupRef> groupRefs = catalog.groupRefs(spans.values().stream().flatMap(List::stream)
                .map(StudentMembership::getGroupId).collect(Collectors.toSet()));

        for (Outcome outcome : outcomes) {
            plan(outcome, group, enrolledOn, subgroupFrom,
                    outcome.student == null ? List.of() : spans.getOrDefault(outcome.student.getId(), List.of()),
                    outcome.student == null ? List.of() : funding.getOrDefault(outcome.student.getId(), List.of()),
                    outcome.student == null ? List.of() : assigned.getOrDefault(outcome.student.getId(), List.of()),
                    groupRefs);
        }

        long invalid = outcomes.stream().filter(outcome -> !outcome.errors.isEmpty()).count();
        if (!dryRun && invalid > 0) {
            throw new BusinessRuleException(PASTE_INVALID,
                    "У вставці є помилки (рядків: %d). Нічого не збережено.".formatted(invalid),
                    Map.of("rows", outcomes.stream().map(this::row).toList()));
        }
        if (!dryRun) {
            write(outcomes, group, enrolledOn, request.orderRef(), semester, subgroupFrom, spans, funding, assigned);
        }
        List<BulkRowDto> result = outcomes.stream().map(this::row).toList();
        return new BulkResult(dryRun, invalid == 0, group.ref(), enrolledOn,
                count(result, BulkAction.CREATE), count(result, BulkAction.UPDATE), count(result, BulkAction.UNCHANGED),
                count(result, BulkAction.ERROR), result);
    }

    private SemesterInfo semester(BulkRequest request, FieldErrors errors) {
        if (request.semesterId() != null) {
            Optional<SemesterInfo> semester = calendar.semester(request.semesterId());
            if (semester.isEmpty()) {
                errors.add("semesterId", "Семестр не знайдено.");
                return null;
            }
            if (request.enrolledOn().isAfter(semester.get().endsOn())) {
                errors.add("enrolledOn", "Дата зарахування пізніша за кінець семестру %s.".formatted(
                        UkrainianText.date(semester.get().endsOn())));
            }
            return semester.get();
        }
        Optional<SemesterInfo> containing = calendar.semesterOn(request.enrolledOn());
        if (containing.isEmpty()) {
            errors.add("semesterId", "Дата зарахування не входить у жоден семестр: оберіть семестр для підгруп.");
            return null;
        }
        return containing.get();
    }

    /** Finds the stored student of every valid row (batch lookups: record books, e-mails, the group's roster). */
    private void match(List<Outcome> outcomes, GroupInfo group, LocalDate enrolledOn) {
        List<Outcome> valid = outcomes.stream().filter(outcome -> outcome.errors.isEmpty()).toList();
        Set<String> recordBooks = valid.stream().map(outcome -> outcome.row.recordBookNo()).filter(Objects::nonNull)
                .collect(Collectors.toSet());
        Set<String> emails = valid.stream().map(outcome -> lower(outcome.row.email())).filter(Objects::nonNull)
                .collect(Collectors.toSet());
        Map<String, Student> byRecordBook = recordBooks.isEmpty() ? Map.of()
                : students.findAllByRecordBookNoIn(recordBooks).stream()
                .collect(Collectors.toMap(Student::getRecordBookNo, student -> student));
        Map<String, Student> byEmail = emails.isEmpty() ? Map.of()
                : students.findAllByLowerEmailIn(emails).stream()
                .collect(Collectors.toMap(student -> lower(student.getEmail()), student -> student));
        Map<String, List<Student>> byName = students.findAllInGroupOn(group.id(), enrolledOn).stream()
                .collect(Collectors.groupingBy(student -> CatalogText.normalize(student.ref().fullName())));
        Map<UUID, Integer> claimed = new HashMap<>();
        for (Outcome outcome : valid) {
            Row row = outcome.row;
            Student byBook = row.recordBookNo() == null ? null : byRecordBook.get(row.recordBookNo());
            Student byMail = row.email() == null ? null : byEmail.get(lower(row.email()));
            if (byBook != null && byMail != null && !byBook.equals(byMail)) {
                outcome.errors.add(new RowError(StudentTsv.EMAIL, "Цей e-mail уже має інший студент: %s"
                        .formatted(byMail.ref().shortName())));
                continue;
            }
            Student match = byBook != null ? byBook : byMail;
            if (match == null) {
                List<Student> namesakes = byName.getOrDefault(CatalogText.normalize(row.fullName()), List.of())
                        .stream()
                        // тезка з іншим номером залікової — інша людина
                        .filter(student -> row.recordBookNo() == null || student.getRecordBookNo() == null)
                        .filter(student -> row.email() == null || student.getEmail() == null)
                        .toList();
                if (namesakes.size() > 1) {
                    outcome.errors.add(new RowError(StudentTsv.NAME,
                            "У групі кілька студентів з таким ПІБ: додайте номер залікової книжки."));
                    continue;
                }
                match = namesakes.isEmpty() ? null : namesakes.getFirst();
            }
            if (match != null && row.recordBookNo() != null && match.getRecordBookNo() != null
                    && !row.recordBookNo().equals(match.getRecordBookNo())) {
                outcome.errors.add(new RowError(StudentTsv.RECORD_BOOK,
                        "У студента з цим e-mail інший номер залікової книжки: %s.".formatted(match.getRecordBookNo())));
                continue;
            }
            if (match == null && byMail != null) {
                outcome.errors.add(new RowError(StudentTsv.EMAIL, "Цей e-mail уже має інший студент: %s"
                        .formatted(byMail.ref().shortName())));
                continue;
            }
            if (match != null) {
                Integer first = claimed.putIfAbsent(match.getId(), row.line());
                if (first != null) {
                    outcome.errors.add(new RowError(StudentTsv.NAME,
                            "Цього студента вже знайдено в рядку %d.".formatted(first)));
                    continue;
                }
                if (row.email() != null && !row.email().equalsIgnoreCase(Objects.toString(match.getEmail(), ""))
                        && byMail != null && !byMail.equals(match)) {
                    outcome.errors.add(new RowError(StudentTsv.EMAIL, "Цей e-mail уже має інший студент: %s"
                            .formatted(byMail.ref().shortName())));
                    continue;
                }
            }
            outcome.student = match;
        }
    }

    /** Decides what to write for one row: enrolment, new fields, funding and subgroup. */
    private void plan(Outcome outcome, GroupInfo group, LocalDate enrolledOn, LocalDate subgroupFrom,
                      List<StudentMembership> spans, List<StudentFunding> funding, List<StudentSubgroup> assigned,
                      Map<UUID, GroupRef> groupRefs) {
        Row row = outcome.row;
        if (row.subgroup() != null && !group.subgroups().contains(row.subgroup())) {
            outcome.errors.add(new RowError(StudentTsv.SUBGROUP, "У групі %s немає підгрупи %d."
                    .formatted(group.code(), row.subgroup())));
        }
        if (!outcome.errors.isEmpty() || outcome.student == null) {
            outcome.funding = row.funding();
            outcome.subgroup = row.subgroup();
            return;
        }
        Student student = outcome.student;
        List<MembershipSpan> history = StudentViews.spans(spans);
        Optional<MembershipSpan> covering = MembershipRules.spanOn(history, enrolledOn);
        if (covering.isPresent() && !covering.get().groupId().equals(group.id())) {
            outcome.errors.add(new RowError(StudentTsv.NAME, "Студент навчається в групі %s: переведіть його в картці студента."
                    .formatted(code(groupRefs, covering.get().groupId()))));
            return;
        }
        if (covering.isEmpty()) {
            MembershipSpan last = history.isEmpty() ? null : history.getLast();
            MembershipAction action = last != null && (last.endReason() == MembershipEndReason.LEAVE
                    || last.endReason() == MembershipEndReason.EXPEL) ? MembershipAction.RETURN : MembershipAction.ENROLL;
            try {
                MembershipRules.plan(history, action, group.id(), enrolledOn, id -> code(groupRefs, id));
            } catch (BusinessRuleException refused) {
                outcome.errors.add(new RowError(StudentTsv.NAME, refused.getMessage()));
                return;
            }
            outcome.enroll = action;
            outcome.changes.add(action == MembershipAction.RETURN ? "поновлено в групі" : "зараховано в групу");
        }
        if (!row.lastName().equals(student.getLastName()) || !row.firstName().equals(student.getFirstName())
                || !Objects.equals(row.middleName(), student.getMiddleName())) {
            outcome.rename = true;
            outcome.changes.add("ПІБ: %s → %s".formatted(student.ref().fullName(), row.fullName()));
        }
        if (row.recordBookNo() != null && student.getRecordBookNo() == null) {
            outcome.recordBook = row.recordBookNo();
            outcome.changes.add("номер залікової книжки");
        }
        if (row.email() != null && !row.email().equalsIgnoreCase(Objects.toString(student.getEmail(), ""))) {
            outcome.email = row.email();
            outcome.changes.add("e-mail");
        }
        if (row.funding() != null && row.funding() != StudentViews.fundingOn(funding, enrolledOn)) {
            outcome.funding = row.funding();
            outcome.changes.add("фінансування: " + fundingLabel(row.funding()));
        }
        if (row.subgroup() != null) {
            List<SubgroupTimeline.Row> timeline = assigned.stream()
                    .filter(assignment -> assignment.getDisciplineId() == null)
                    .map(assignment -> new SubgroupTimeline.Row(assignment.getId(), assignment.getSubgroupNumber(),
                            assignment.getValidFrom(), assignment.getValidTo()))
                    .toList();
            if (!SubgroupTimeline.plan(timeline, subgroupFrom, row.subgroup()).unchanged()) {
                outcome.subgroup = row.subgroup();
                outcome.changes.add("підгрупа " + row.subgroup());
            }
        }
    }

    private void write(List<Outcome> outcomes, GroupInfo group, LocalDate enrolledOn, String orderRef,
                       SemesterInfo semester, LocalDate subgroupFrom, Map<UUID, List<StudentMembership>> spans,
                       Map<UUID, List<StudentFunding>> funding, Map<UUID, List<StudentSubgroup>> assigned) {
        String order = StudentService.blankToNull(orderRef);
        for (Outcome outcome : outcomes.stream().filter(outcome -> outcome.created).toList()) {
            Row row = outcome.row;
            Student student = new Student(row.lastName(), row.firstName(), row.middleName());
            student.setRecordBookNo(row.recordBookNo());
            student.setEmail(row.email());
            outcome.student = students.save(student);
        }
        students.flush();
        for (Outcome outcome : outcomes) {
            Student student = outcome.student;
            if (outcome.created) {
                memberships.save(new StudentMembership(student.getId(), group.id(), enrolledOn,
                        MembershipReason.ENROLL, order));
            } else {
                if (outcome.rename) {
                    student.setName(outcome.row.lastName(), outcome.row.firstName(), outcome.row.middleName());
                }
                if (outcome.recordBook != null) {
                    student.setRecordBookNo(outcome.recordBook);
                }
                if (outcome.email != null) {
                    student.setEmail(outcome.email);
                }
                if (outcome.enroll != null) {
                    List<StudentMembership> stored = new ArrayList<>(spans.getOrDefault(student.getId(), List.of()));
                    studentService.record(student, stored, outcome.enroll, group.id(), enrolledOn, order);
                }
            }
            if (outcome.funding != null) {
                Optional<StudentFunding> sameDay = funding.getOrDefault(student.getId(), List.of()).stream()
                        .filter(record -> record.getValidFrom().equals(enrolledOn)).findFirst();
                if (sameDay.isPresent()) {
                    sameDay.get().setFunding(outcome.funding);
                } else {
                    fundings.save(new StudentFunding(student.getId(), outcome.funding, enrolledOn));
                }
            }
            if (outcome.subgroup != null) {
                subgroupService.change(semester.id(), group.id(), student.getId(), null, subgroupFrom, outcome.subgroup,
                        assigned.getOrDefault(student.getId(), List.of()));
            }
        }
        students.flush();
    }

    private BulkRowDto row(Outcome outcome) {
        Row row = outcome.row;
        BulkAction action = outcome.action();
        UUID studentId = action == BulkAction.ERROR || outcome.student == null ? null : outcome.student.getId();
        return new BulkRowDto(row.line(), action, studentId, row.lastName(), row.firstName(), row.middleName(),
                row.recordBookNo(), row.email(), row.funding(), row.subgroup(), List.copyOf(outcome.changes),
                outcome.errors.stream().map(error -> new BulkErrorDto(error.column(), error.message())).toList());
    }

    private static int count(List<BulkRowDto> rows, BulkAction action) {
        return (int) rows.stream().filter(row -> row.action() == action).count();
    }

    private static String code(Map<UUID, GroupRef> refs, UUID groupId) {
        GroupRef ref = refs.get(groupId);
        return ref == null ? "?" : ref.code();
    }

    private static String lower(String value) {
        return value == null ? null : value.toLowerCase(Locale.ROOT);
    }

    static String fundingLabel(Funding funding) {
        return switch (funding) {
            case REGIONAL_ORDER -> "бюджет";
            case CONTRACT -> "контракт";
            case OTHER -> "інше";
        };
    }
}
