package ua.vtc.rozklad.core.reports.internal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyCollection;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.YearMonth;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.test.util.ReflectionTestUtils;
import ua.vtc.rozklad.core.catalog.CatalogQueries;
import ua.vtc.rozklad.core.catalog.Department;
import ua.vtc.rozklad.core.catalog.DepartmentRepository;
import ua.vtc.rozklad.core.catalog.GroupInfo;
import ua.vtc.rozklad.core.catalog.Specialty;
import ua.vtc.rozklad.core.catalog.SpecialtyRepository;
import ua.vtc.rozklad.core.contingent.ContingentQueries;
import ua.vtc.rozklad.core.contingent.StudentRef;
import ua.vtc.rozklad.core.curator.CuratorQueries;
import ua.vtc.rozklad.core.curator.ExcuseRange;
import ua.vtc.rozklad.core.curator.ExcuseReason;
import ua.vtc.rozklad.core.journal.JournalQueries;
import ua.vtc.rozklad.core.journal.StudentAbsence;
import ua.vtc.rozklad.core.reports.BuiltReport;
import ua.vtc.rozklad.core.reports.ReportChannel;
import ua.vtc.rozklad.core.reports.ReportContext;
import ua.vtc.rozklad.core.reports.ReportParams;
import ua.vtc.rozklad.core.reports.ReportScope;
import ua.vtc.rozklad.core.reports.ReportTarget;
import ua.vtc.rozklad.officedocs.ReportDocument;
import ua.vtc.rozklad.officedocs.RowStyle;
import ua.vtc.rozklad.officedocs.Section;
import ua.vtc.rozklad.officedocs.Table;

/**
 * D-01 «Пропуски за відділеннями» on generated names: groups by department (and «Без відділення»), groups without
 * students skipped, excused hours, the named list of unexcused absentees, the admin-only college scope.
 */
class DepartmentAbsenceBuilderTest {

    private static final YearMonth OCTOBER = YearMonth.of(2026, 10);
    private static final LocalDate FROM = OCTOBER.atDay(1);
    private static final LocalDate TO = OCTOBER.atEndOfMonth();
    private static final ReportContext CONTEXT = new ReportContext(ReportChannel.ADMIN, UUID.randomUUID(), "admin",
            null, LocalDate.of(2026, 11, 20));

    private final CatalogQueries catalog = mock(CatalogQueries.class);
    private final SpecialtyRepository specialties = mock(SpecialtyRepository.class);
    private final DepartmentRepository departments = mock(DepartmentRepository.class);
    private final ContingentQueries contingent = mock(ContingentQueries.class);
    private final JournalQueries journal = mock(JournalQueries.class);
    private final CuratorQueries curators = mock(CuratorQueries.class);
    private final SignatoryReader signatories = mock(SignatoryReader.class);
    private final DepartmentAbsenceBuilder builder = new DepartmentAbsenceBuilder(catalog, specialties, departments,
            contingent, journal, curators, signatories);

    private final Department computing = department("Комп'ютерне");
    private final Department economics = department("Економічне");
    private final Specialty ki = specialty("КІ", computing.getId());
    private final Specialty ek = specialty("ЕК", economics.getId());
    private final GroupInfo ki41 = group("4КІ1", 4, ki.getId());
    private final GroupInfo ki21 = group("2КІ1", 2, ki.getId());
    private final GroupInfo ek31 = group("3ЕК1", 3, ek.getId());
    private final GroupInfo orphan = group("1ПР1", 1, null);
    private final GroupInfo empty = group("1КІ9", 1, ki.getId());
    private final StudentRef bondar = new StudentRef(UUID.randomUUID(), "Бондарчук", "Ярина", null);
    private final StudentRef koval = new StudentRef(UUID.randomUUID(), "Ковальчишин", "Тарас", null);
    private final StudentRef melnyk = new StudentRef(UUID.randomUUID(), "Мельничук", "Ольга", null);

    @BeforeEach
    void data() {
        when(catalog.activeGroups()).thenReturn(List.of(orphan, empty, ki21, ek31, ki41));
        when(contingent.memberCounts(anyCollection(), eq(FROM), eq(TO))).thenReturn(Map.of(
                ki41.id(), 20, ki21.id(), 25, ek31.id(), 10, orphan.id(), 5));
        when(specialties.findAll()).thenReturn(List.of(ki, ek));
        when(departments.findAll()).thenReturn(List.of(computing, economics));
        when(journal.absenceHours(ki41.id(), FROM, TO)).thenReturn(List.of(
                absence(bondar, 5, 2, false), absence(bondar, 6, 2, false), absence(koval, 7, 2, true)));
        when(journal.absenceHours(ki21.id(), FROM, TO)).thenReturn(List.of());
        when(journal.absenceHours(ek31.id(), FROM, TO)).thenReturn(List.of(absence(melnyk, 8, 4, false)));
        when(journal.absenceHours(orphan.id(), FROM, TO)).thenReturn(List.of());
        when(curators.excuseRanges(ki41.id(), FROM, TO)).thenReturn(List.of(new ExcuseRange(UUID.randomUUID(),
                bondar.id(), ki41.id(), LocalDate.of(2026, 10, 6), LocalDate.of(2026, 10, 6), ExcuseReason.MEDICAL)));
        when(curators.excuseRanges(ek31.id(), FROM, TO)).thenReturn(List.of());
        when(contingent.studentRefs(Set.of(bondar.id(), melnyk.id())))
                .thenReturn(Map.of(bondar.id(), bondar, melnyk.id(), melnyk));
        when(signatories.of(DepartmentAbsenceBuilder.KIND)).thenReturn(List.of());
    }

    @Test
    void itIsAnAdminOnlyBackgroundReportForTheCurrentMonthByDefault() {
        assertThat(builder.definition().scope()).isEqualTo(ReportScope.COLLEGE);
        assertThat(builder.definition().async()).isTrue();
        assertThat(builder.definition().channels()).containsExactly(ReportChannel.ADMIN);
        ReportParams params = builder.normalize(ReportParams.parse(builder.definition().params(), Map.of()), CONTEXT);
        assertThat(params.month("month")).contains(YearMonth.of(2026, 11));
        assertThat(builder.target(params, CONTEXT)).isEqualTo(ReportTarget.college());
    }

    @Test
    void groupsComeByDepartmentWithTotalsAndExcusedHours() {
        DepartmentAbsenceBuilder.Summary summary = builder.summary(OCTOBER);

        assertThat(summary.departments()).extracting(DepartmentAbsenceBuilder.DepartmentLine::name)
                .containsExactly("Економічне", "Комп'ютерне", "Без відділення");
        DepartmentAbsenceBuilder.DepartmentLine computingLine = summary.departments().get(1);
        assertThat(computingLine.groups()).extracting(DepartmentAbsenceBuilder.GroupLine::code)
                .containsExactly("2КІ1", "4КІ1");
        assertThat(computingLine.groups().get(1).hours()).isEqualTo(new AbsenceTally.Hours(6, 4));
        assertThat(computingLine.studentCount()).isEqualTo(45);
        assertThat(summary.students()).isEqualTo(60);
        assertThat(summary.hours()).isEqualTo(new AbsenceTally.Hours(8, 4));
        // Бондарчук: 2 неповажні з 4; Ковальчишин — лише поважні, тож не в переліку
        assertThat(computingLine.students()).extracting(s -> s.student().lastName()).containsExactly("Бондарчук");
        assertThat(summary.departments().get(0).students()).extracting(s -> s.hours().unexcused())
                .containsExactly(2);
        verify(journal, never()).absenceHours(eq(empty.id()), any(), any());
        verify(curators, never()).excuseRanges(eq(ki21.id()), any(), any());
    }

    @Test
    void theDocumentHasAGroupsSheetAndANamedStudentsSheet() {
        ReportParams params = builder.normalize(ReportParams.parse(builder.definition().params(),
                Map.of("month", "2026-10")), CONTEXT);
        BuiltReport built = builder.build(params, CONTEXT);
        ReportDocument document = built.document();

        assertThat(built.fileBaseName()).isEqualTo("Пропуски за відділеннями за жовтень 2026 р.");
        assertThat(document.sections()).extracting(Section::name).containsExactly("Групи", "Студенти");
        Table groups = table(document.sections().get(0));
        assertThat(groups.widthMm()).isLessThanOrEqualTo(267);
        assertThat(groups.rows().get(0).isSection()).isTrue();
        assertThat(groups.rows().get(0).cells().getFirst().value()).isEqualTo("Відділення: Економічне");
        assertThat(groups.rows().getLast().style()).isEqualTo(RowStyle.TOTAL);
        assertThat(groups.rows().getLast().cells()).extracting(cell -> cell.value())
                .containsExactly(null, "Разом по коледжу", new BigDecimal(60), new BigDecimal(8), new BigDecimal(4),
                        new BigDecimal(4), new BigDecimal("0.1"));
        Table students = table(document.sections().get(1));
        assertThat(students.widthMm()).isLessThanOrEqualTo(267);
        assertThat(students.rows()).extracting(row -> row.cells().size() > 1 ? row.cells().get(1).value() : null)
                .contains("Мельничук Ольга", "Бондарчук Ярина");
    }

    @Test
    void anEmptyCollegeStillMakesADocument() {
        when(catalog.activeGroups()).thenReturn(List.of());

        BuiltReport built = builder.build(builder.normalize(ReportParams.parse(builder.definition().params(),
                Map.of("month", "2026-10")), CONTEXT), CONTEXT);

        assertThat(table(built.document().sections().get(0)).rows()).hasSize(1);
        verify(contingent, never()).memberCounts(any(), any(), any());
        verify(contingent, never()).studentRefs(any());
    }

    private static Table table(Section section) {
        return section.blocks().stream().filter(Table.class::isInstance).map(Table.class::cast).findFirst()
                .orElseThrow();
    }

    private static StudentAbsence absence(StudentRef student, int day, int pair, boolean excused) {
        return new StudentAbsence(student.id(), LocalDate.of(2026, 10, day), pair, UUID.randomUUID(), 2, excused);
    }

    private static Department department(String name) {
        Department department = new Department(name, null);
        ReflectionTestUtils.setField(department, "id", UUID.randomUUID());
        return department;
    }

    private static Specialty specialty(String letters, UUID departmentId) {
        Specialty specialty = new Specialty(letters, "Спеціальність " + letters);
        specialty.setDepartmentId(departmentId);
        ReflectionTestUtils.setField(specialty, "id", UUID.randomUUID());
        return specialty;
    }

    private static GroupInfo group(String code, int course, UUID specialtyId) {
        return new GroupInfo(UUID.randomUUID(), code, course, specialtyId, 1, 25, 1, null, null, true, List.of());
    }
}
