package ua.vtc.rozklad.core.reports.internal;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.LocalDate;
import java.time.YearMonth;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;
import org.springframework.stereotype.Component;
import ua.vtc.rozklad.core.catalog.CatalogQueries;
import ua.vtc.rozklad.core.catalog.Department;
import ua.vtc.rozklad.core.catalog.DepartmentRepository;
import ua.vtc.rozklad.core.catalog.GroupInfo;
import ua.vtc.rozklad.core.catalog.Specialty;
import ua.vtc.rozklad.core.catalog.SpecialtyRepository;
import ua.vtc.rozklad.core.contingent.ContingentQueries;
import ua.vtc.rozklad.core.contingent.StudentRef;
import ua.vtc.rozklad.core.curator.CuratorQueries;
import ua.vtc.rozklad.core.journal.JournalQueries;
import ua.vtc.rozklad.core.journal.StudentAbsence;
import ua.vtc.rozklad.core.reports.BuiltReport;
import ua.vtc.rozklad.core.reports.ReportBuilder;
import ua.vtc.rozklad.core.reports.ReportChannel;
import ua.vtc.rozklad.core.reports.ReportContext;
import ua.vtc.rozklad.core.reports.ReportDefinition;
import ua.vtc.rozklad.core.reports.ReportFormat;
import ua.vtc.rozklad.core.reports.ReportKind;
import ua.vtc.rozklad.core.reports.ReportParam;
import ua.vtc.rozklad.core.reports.ReportParamType;
import ua.vtc.rozklad.core.reports.ReportParams;
import ua.vtc.rozklad.core.reports.ReportScope;
import ua.vtc.rozklad.core.reports.ReportSignatorySet;
import ua.vtc.rozklad.core.reports.ReportTarget;
import ua.vtc.rozklad.core.reports.internal.AbsenceTally.Counted;
import ua.vtc.rozklad.core.reports.internal.AbsenceTally.Hours;
import ua.vtc.rozklad.core.shared.text.UkrainianText;
import ua.vtc.rozklad.officedocs.Column;
import ua.vtc.rozklad.officedocs.KeyValueHeader;
import ua.vtc.rozklad.officedocs.Paragraph;
import ua.vtc.rozklad.officedocs.ReportDocument;
import ua.vtc.rozklad.officedocs.Row;
import ua.vtc.rozklad.officedocs.RowStyle;
import ua.vtc.rozklad.officedocs.Signatures;
import ua.vtc.rozklad.officedocs.Table;
import ua.vtc.rozklad.officedocs.Title;

/**
 * D-01 «Пропуски за відділеннями за місяць»: every active group of the college grouped by department (відділення,
 * through the group's specialty), with its students, missed hours and the excused part, and on a second sheet the
 * students with unexcused hours by name. College scope, so ADMIN only, and always a background job: it reads the
 * absences and excuses group by group (two statements per group plus a fixed few), the same rules as
 * {@link AbsenceMonthlyBuilder}.
 */
@Component
public class DepartmentAbsenceBuilder implements ReportBuilder {

    public static final ReportKind KIND = ReportKind.of("department-absences");
    static final String MONTH = "month";
    static final String NO_DEPARTMENT = "Без відділення";

    private static final DateTimeFormatter DAY = DateTimeFormatter.ofPattern("dd.MM.yyyy");
    private static final ReportDefinition DEFINITION = new ReportDefinition(KIND, "Пропуски за відділеннями",
            "Години пропусків груп за місяць за відділеннями й студенти з неповажними пропусками.",
            ReportScope.COLLEGE, List.of(ReportFormat.XLSX, ReportFormat.DOCX, ReportFormat.PDF),
            List.of(ReportParam.optional(MONTH, ReportParamType.MONTH, "Місяць")),
            Set.of(ReportChannel.ADMIN), true, ReportFormat.DOCX);

    private final CatalogQueries catalog;
    private final SpecialtyRepository specialties;
    private final DepartmentRepository departments;
    private final ContingentQueries contingent;
    private final JournalQueries journal;
    private final CuratorQueries curators;
    private final SignatoryReader signatories;

    public DepartmentAbsenceBuilder(CatalogQueries catalog, SpecialtyRepository specialties,
                                    DepartmentRepository departments, ContingentQueries contingent,
                                    JournalQueries journal, CuratorQueries curators, SignatoryReader signatories) {
        this.catalog = catalog;
        this.specialties = specialties;
        this.departments = departments;
        this.contingent = contingent;
        this.journal = journal;
        this.curators = curators;
        this.signatories = signatories;
    }

    @Override
    public ReportDefinition definition() {
        return DEFINITION;
    }

    /** The month defaults to the current one (Kyiv). */
    @Override
    public ReportParams normalize(ReportParams params, ReportContext context) {
        return params.has(MONTH) ? params : params.with(MONTH, YearMonth.from(context.today()).toString());
    }

    @Override
    public ReportTarget target(ReportParams params, ReportContext context) {
        return ReportTarget.college();
    }

    @Override
    public BuiltReport build(ReportParams params, ReportContext context) {
        YearMonth month = params.month(MONTH).orElseThrow(() -> new IllegalStateException("month is absent"));
        Summary summary = summary(month);
        String period = TeacherTimesheetBuilder.monthTitle(month);
        ReportDocument.Builder document = ReportDocument.builder("Пропуски за відділеннями " + month)
                .landscape()
                .section("Групи")
                .title(Title.of("ЗВЕДЕННЯ ПРОПУСКІВ ЗАНЯТЬ ЗА ВІДДІЛЕННЯМИ", "за " + period))
                .keyValues(header(summary, context.today()))
                .table(groupTable(summary));
        if (summary.departments().isEmpty()) {
            document.paragraph(Paragraph.note("У цьому місяці в групах немає студентів."));
        }
        document.paragraph(Paragraph.note("Поважні — пропуски з позначкою поважної причини або в дні довідки "
                + "куратора. Скасовані пари й запізнення не враховано."));
        // підписи — лише ті, що адміністратор налаштував для цього звіту (вигаданих посад не додаємо)
        List<ReportSignatorySet.Line> lines = signatories.of(KIND);
        if (!lines.isEmpty()) {
            document.signatures(new Signatures(lines.stream()
                    .map(line -> new Signatures.Signatory(line.getTitle(), line.getFullName())).toList()));
        }
        document.section("Студенти")
                .title(Title.of("СТУДЕНТИ З НЕПОВАЖНИМИ ПРОПУСКАМИ", "за " + period))
                .table(studentTable(summary));
        if (summary.departments().stream().allMatch(d -> d.students().isEmpty())) {
            document.paragraph(Paragraph.note("Неповажних пропусків у цьому місяці немає."));
        }
        return new BuiltReport(document.build(), "Пропуски за відділеннями за " + period, revision(month, summary));
    }

    /** Reads and assembles the month: departments in name order, groups by course and code. */
    Summary summary(YearMonth month) {
        LocalDate from = month.atDay(1);
        LocalDate to = month.atEndOfMonth();
        List<GroupInfo> groups = catalog.activeGroups();
        Map<UUID, Integer> counts = groups.isEmpty() ? Map.of()
                : contingent.memberCounts(groups.stream().map(GroupInfo::id).toList(), from, to);
        Map<UUID, UUID> departmentOfSpecialty = new HashMap<>();
        for (Specialty specialty : specialties.findAll()) {
            departmentOfSpecialty.put(specialty.getId(), specialty.getDepartmentId());
        }
        Map<UUID, String> departmentNames = new HashMap<>();
        for (Department department : departments.findAll()) {
            departmentNames.put(department.getId(), department.getName());
        }

        Map<String, List<GroupLine>> byDepartment = new HashMap<>();
        Map<String, List<StudentHours>> studentsByDepartment = new HashMap<>();
        Map<UUID, Hours> unexcused = new HashMap<>();
        Map<UUID, String> groupOfStudent = new HashMap<>();
        Map<UUID, String> departmentOfStudent = new HashMap<>();
        for (GroupInfo group : groups) {
            Integer students = counts.get(group.id());
            if (students == null || students == 0) {
                continue;
            }
            List<StudentAbsence> absences = journal.absenceHours(group.id(), from, to);
            List<Counted> counted = absences.isEmpty() ? List.of()
                    : AbsenceTally.classify(absences, curators.excuseRanges(group.id(), from, to));
            UUID departmentId = group.specialtyId() == null ? null : departmentOfSpecialty.get(group.specialtyId());
            String department = departmentId == null ? NO_DEPARTMENT
                    : departmentNames.getOrDefault(departmentId, NO_DEPARTMENT);
            byDepartment.computeIfAbsent(department, name -> new ArrayList<>())
                    .add(new GroupLine(group.code(), group.course(), students, AbsenceTally.total(counted)));
            AbsenceTally.byStudent(counted).forEach((student, hours) -> {
                if (hours.unexcused() > 0) {
                    unexcused.merge(student, hours, Hours::plus);
                    groupOfStudent.putIfAbsent(student, group.code());
                    departmentOfStudent.putIfAbsent(student, department);
                }
            });
        }
        Map<UUID, StudentRef> names = unexcused.isEmpty() ? Map.of() : contingent.studentRefs(unexcused.keySet());
        unexcused.forEach((id, hours) -> {
            StudentRef ref = names.get(id);
            if (ref != null) {
                studentsByDepartment.computeIfAbsent(departmentOfStudent.get(id), name -> new ArrayList<>())
                        .add(new StudentHours(ref, groupOfStudent.get(id), hours));
            }
        });
        return assemble(byDepartment, studentsByDepartment);
    }

    /** Pure ordering and totals (unit-tested without Spring). */
    static Summary assemble(Map<String, List<GroupLine>> groups, Map<String, List<StudentHours>> students) {
        Comparator<String> departmentOrder = (a, b) -> {
            if (a.equals(b)) {
                return 0;
            }
            if (a.equals(NO_DEPARTMENT) || b.equals(NO_DEPARTMENT)) {
                return a.equals(NO_DEPARTMENT) ? 1 : -1;
            }
            return UkrainianText.collator().compare(a, b);
        };
        Comparator<StudentHours> studentOrder = Comparator
                .comparingInt((StudentHours s) -> -s.hours().unexcused())
                .thenComparing(StudentHours::group, UkrainianText.collator())
                .thenComparing(StudentHours::student, StudentRef.ROSTER_ORDER);
        List<DepartmentLine> lines = groups.keySet().stream().sorted(departmentOrder)
                .map(name -> new DepartmentLine(name,
                        groups.get(name).stream().sorted(Comparator.comparingInt(GroupLine::course)
                                .thenComparing(GroupLine::code, UkrainianText.collator())).toList(),
                        students.getOrDefault(name, List.of()).stream().sorted(studentOrder).toList()))
                .toList();
        return new Summary(lines);
    }

    private static KeyValueHeader header(Summary summary, LocalDate today) {
        Map<String, String> values = new LinkedHashMap<>();
        Hours hours = summary.hours();
        values.put("Станом на", DAY.format(today));
        values.put("Груп", String.valueOf(summary.departments().stream().mapToInt(d -> d.groups().size()).sum()));
        values.put("Студентів", String.valueOf(summary.students()));
        values.put("Пропущено", hours.total() + " год (поважні " + hours.excused() + ", неповажні "
                + hours.unexcused() + ")");
        return KeyValueHeader.of(values);
    }

    /** № · Група · Студентів · Пропущено · Поважні · Неповажні · На студента; a section row per department. */
    static Table groupTable(Summary summary) {
        Table.Builder table = Table.builder()
                .column(Column.number("№", 10))
                .column(Column.text("Група", 60))
                .column(Column.number("Студентів", 30))
                .column(Column.number("Пропущено, год", 36))
                .column(Column.number("Поважні", 36))
                .column(Column.number("Неповажні", 36))
                .column(Column.decimal("На одного студента, год", 59, 1))
                .frozenColumns(2);
        int number = 0;
        for (DepartmentLine department : summary.departments()) {
            table.row(Row.section("Відділення: " + department.name()));
            for (GroupLine group : department.groups()) {
                number++;
                table.row(number, group.code(), group.students(), group.hours().total(), group.hours().excused(),
                        group.hours().unexcused(), perStudent(group.hours().total(), group.students()));
            }
            table.row(Row.styled(RowStyle.BOLD, null, "Разом по відділенню", department.studentCount(),
                    department.hours().total(), department.hours().excused(), department.hours().unexcused(),
                    perStudent(department.hours().total(), department.studentCount())));
        }
        Hours total = summary.hours();
        table.row(Row.styled(RowStyle.TOTAL, null, "Разом по коледжу", summary.students(), total.total(),
                total.excused(), total.unexcused(), perStudent(total.total(), summary.students())));
        return table.build();
    }

    /** № · Студент · Група · Пропущено · Поважні · Неповажні; most unexcused first within a department. */
    static Table studentTable(Summary summary) {
        Table.Builder table = Table.builder()
                .column(Column.number("№", 10))
                .column(Column.text("Прізвище, ім'я, по батькові", 120))
                .column(Column.text("Група", 30))
                .column(Column.number("Пропущено, год", 35))
                .column(Column.number("Поважні", 35))
                .column(Column.number("Неповажні", 37))
                .frozenColumns(2);
        int number = 0;
        for (DepartmentLine department : summary.departments()) {
            if (department.students().isEmpty()) {
                continue;
            }
            table.row(Row.section("Відділення: " + department.name()));
            for (StudentHours student : department.students()) {
                number++;
                table.row(number, student.student().fullName(), student.group(), student.hours().total(),
                        student.hours().excused(), student.hours().unexcused());
            }
        }
        return table.build();
    }

    private static Double perStudent(int hours, int students) {
        return students == 0 ? null : Math.round(hours * 10.0 / students) / 10.0;
    }

    static String revision(YearMonth month, Summary summary) {
        String data = month + "|" + summary.departments().stream().map(Object::toString)
                .collect(Collectors.joining("|"));
        try {
            byte[] hash = MessageDigest.getInstance("SHA-256").digest(data.getBytes(StandardCharsets.UTF_8));
            return HexFormat.of().formatHex(hash, 0, 8);
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException("SHA-256 is part of every JDK", e);
        }
    }

    /** One group of the month. */
    record GroupLine(String code, int course, int students, Hours hours) {
    }

    /** A student with unexcused hours in the month. */
    record StudentHours(StudentRef student, String group, Hours hours) {
    }

    /** A department with its groups and named students. */
    record DepartmentLine(String name, List<GroupLine> groups, List<StudentHours> students) {

        int studentCount() {
            return groups.stream().mapToInt(GroupLine::students).sum();
        }

        Hours hours() {
            Hours sum = Hours.ZERO;
            for (GroupLine group : groups) {
                sum = sum.plus(group.hours());
            }
            return sum;
        }
    }

    /** The whole month. */
    record Summary(List<DepartmentLine> departments) {

        int students() {
            return departments.stream().mapToInt(DepartmentLine::studentCount).sum();
        }

        Hours hours() {
            Hours sum = Hours.ZERO;
            for (DepartmentLine department : departments) {
                sum = sum.plus(department.hours());
            }
            return sum;
        }
    }
}
