package ua.vtc.rozklad.core.reports.internal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.io.ByteArrayInputStream;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import org.apache.poi.xwpf.extractor.XWPFWordExtractor;
import org.apache.poi.xwpf.usermodel.XWPFDocument;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import ua.vtc.rozklad.contracts.Parity;
import ua.vtc.rozklad.core.calendar.CalendarQueries;
import ua.vtc.rozklad.core.calendar.SemesterInfo;
import ua.vtc.rozklad.core.catalog.CatalogQueries;
import ua.vtc.rozklad.core.catalog.Employment;
import ua.vtc.rozklad.core.catalog.GroupInfo;
import ua.vtc.rozklad.core.catalog.TeacherInfo;
import ua.vtc.rozklad.core.contingent.ContingentQueries;
import ua.vtc.rozklad.core.contingent.StudentRef;
import ua.vtc.rozklad.core.contingent.SubgroupSpan;
import ua.vtc.rozklad.core.reports.BuiltReport;
import ua.vtc.rozklad.core.reports.ReportChannel;
import ua.vtc.rozklad.core.reports.ReportContext;
import ua.vtc.rozklad.core.reports.ReportParams;
import ua.vtc.rozklad.core.reports.ReportSignatorySet;
import ua.vtc.rozklad.core.reports.ReportTarget;
import ua.vtc.rozklad.core.shared.error.NotFoundException;
import ua.vtc.rozklad.officedocs.DocxReportWriter;
import ua.vtc.rozklad.officedocs.KeyValueHeader;
import ua.vtc.rozklad.officedocs.Paragraph;
import ua.vtc.rozklad.officedocs.ReportDocument;
import ua.vtc.rozklad.officedocs.Signatures;
import ua.vtc.rozklad.officedocs.Table;
import ua.vtc.rozklad.officedocs.Title;

/** D-05 «Список групи» on generated names: order, subgroups, header, signatories, revision, DOCX text. */
class GroupRosterBuilderTest {

    private static final LocalDate DAY = LocalDate.of(2026, 11, 20);
    private static final UUID GROUP = UUID.fromString("0190f0a0-0000-7000-8000-0000000000a1");
    private static final UUID CURATOR = UUID.fromString("0190f0a0-0000-7000-8000-0000000000c1");
    private static final UUID SEMESTER = UUID.fromString("0190f0a0-0000-7000-8000-0000000000e1");
    private static final StudentRef BONDAR = new StudentRef(UUID.fromString("0190f0a0-0000-7000-8000-000000000101"),
            "Бондарчук", "Ярина", "Олегівна");
    private static final StudentRef KOVAL = new StudentRef(UUID.fromString("0190f0a0-0000-7000-8000-000000000102"),
            "Ковальчишин", "Тарас", null);
    private static final ReportContext CONTEXT = new ReportContext(ReportChannel.ADMIN, UUID.randomUUID(), "admin",
            null, DAY);

    private final CatalogQueries catalog = mock(CatalogQueries.class);
    private final CalendarQueries calendar = mock(CalendarQueries.class);
    private final ContingentQueries contingent = mock(ContingentQueries.class);
    private final SignatoryService signatories = mock(SignatoryService.class);
    private final GroupRosterBuilder builder = new GroupRosterBuilder(catalog, calendar, contingent, signatories);

    @BeforeEach
    void data() {
        when(catalog.group(GROUP)).thenReturn(Optional.of(group(List.of(1, 2))));
        when(catalog.teacher(CURATOR)).thenReturn(Optional.of(new TeacherInfo(CURATOR, "Гнатюк", "Марта", "Іванівна",
                "Гнатюк М.І.", "Гнатюк М.І.", null, Employment.STAFF, true, null)));
        when(contingent.studentsOn(GROUP, DAY)).thenReturn(List.of(BONDAR, KOVAL));
        when(calendar.semesterOn(DAY)).thenReturn(Optional.of(new SemesterInfo(SEMESTER, "I семестр", 1, "2026/2027",
                LocalDate.of(2026, 9, 1), LocalDate.of(2026, 12, 30), Parity.NUMERATOR, null, 17, null, true)));
        when(contingent.subgroupAssignments(SEMESTER, GROUP)).thenReturn(List.of(
                new SubgroupSpan(BONDAR.id(), null, 2, LocalDate.of(2026, 9, 1), null),
                new SubgroupSpan(KOVAL.id(), UUID.randomUUID(), 1, LocalDate.of(2026, 9, 1), null)));
        when(signatories.of(GroupRosterBuilder.KIND)).thenReturn(List.of(
                new ReportSignatorySet.Line("Завідувач відділення", "П. Тестовий")));
    }

    @Test
    void theDateDefaultsToTodayAndTheTargetIsTheGroup() {
        ReportParams params = builder.normalize(params(Map.of("groupId", GROUP.toString())), CONTEXT);

        assertThat(params.requireDate("date")).isEqualTo(DAY);
        assertThat(builder.target(params, CONTEXT)).isEqualTo(ReportTarget.group(GROUP));
        ReportParams explicit = params(Map.of("groupId", GROUP.toString(), "date", "2026-09-01"));
        assertThat(builder.normalize(explicit, CONTEXT)).isEqualTo(explicit);
    }

    @Test
    void studentsComeInRosterOrderWithTheirDefaultSubgroupAndSignatories() {
        BuiltReport report = builder.build(normalized(), CONTEXT);
        ReportDocument document = report.document();

        assertThat(report.fileBaseName()).isEqualTo("Список групи 4КІ1 на 20.11.2026");
        assertThat(block(document, Title.class).text()).isEqualTo("СПИСОК СТУДЕНТІВ ГРУПИ 4КІ1");
        assertThat(block(document, Title.class).subtitles()).containsExactly("станом на 20.11.2026");
        assertThat(block(document, KeyValueHeader.class).entries()).extracting(KeyValueHeader.Entry::value)
                .containsExactly("4", "Гнатюк Марта Іванівна", "2");
        Table table = block(document, Table.class);
        assertThat(table.columns()).extracting(column -> column.header())
                .containsExactly("№", "Прізвище, ім'я, по батькові", "Підгрупа", "Примітка");
        assertThat(table.widthMm()).isEqualTo(170);
        assertThat(table.rows()).hasSize(2);
        assertThat(table.rows().get(0).cells()).extracting(cell -> cell.value())
                .containsExactly(BigDecimal.ONE, "Бондарчук Ярина Олегівна", BigDecimal.TWO, null);
        // призначення лише для однієї дисципліни не є підгрупою за замовчуванням
        assertThat(table.rows().get(1).cells()).extracting(cell -> cell.value())
                .containsExactly(BigDecimal.TWO, "Ковальчишин Тарас", null, null);
        assertThat(block(document, Signatures.class).signatories()).containsExactly(
                new Signatures.Signatory("Куратор групи", "Гнатюк М.І."),
                new Signatures.Signatory("Завідувач відділення", "П. Тестовий"));
    }

    @Test
    void aGroupWithoutSubgroupsHasNoSubgroupColumnAndNeedsNoSemester() {
        when(catalog.group(GROUP)).thenReturn(Optional.of(group(List.of())));

        Table table = block(builder.build(normalized(), CONTEXT).document(), Table.class);

        assertThat(table.columns()).hasSize(3);
        assertThat(table.widthMm()).isEqualTo(170);
        verify(calendar, never()).semesterOn(any());
    }

    @Test
    void anEmptyGroupWithoutCuratorStillMakesADocument() {
        when(catalog.group(GROUP)).thenReturn(Optional.of(new GroupInfo(GROUP, "4КІ1", 4, null, 1, null, 1, null,
                null, true, List.of())));
        when(contingent.studentsOn(GROUP, DAY)).thenReturn(List.of());
        when(signatories.of(GroupRosterBuilder.KIND)).thenReturn(List.of());

        ReportDocument document = builder.build(normalized(), CONTEXT).document();

        assertThat(block(document, Table.class).rows()).isEmpty();
        assertThat(block(document, Paragraph.class).text()).isEqualTo("На цю дату в групі немає студентів.");
        assertThat(block(document, KeyValueHeader.class).entries().get(1).value()).isEqualTo("не призначено");
        assertThat(block(document, Signatures.class).signatories())
                .containsExactly(new Signatures.Signatory("Куратор групи", ""));
    }

    @Test
    void theRevisionChangesOnlyWithTheData() {
        String first = builder.build(normalized(), CONTEXT).dataRevision();
        String again = builder.build(normalized(), CONTEXT).dataRevision();
        when(contingent.studentsOn(GROUP, DAY)).thenReturn(List.of(BONDAR));
        String fewer = builder.build(normalized(), CONTEXT).dataRevision();

        assertThat(first).hasSize(16).isEqualTo(again).isNotEqualTo(fewer);
    }

    @Test
    void anUnknownGroupIsNotFound() {
        UUID missing = UUID.randomUUID();
        when(catalog.group(missing)).thenReturn(Optional.empty());

        assertThatThrownBy(() -> builder.build(params(Map.of("groupId", missing.toString(), "date", "2026-11-20")),
                CONTEXT)).isInstanceOf(NotFoundException.class);
    }

    @Test
    void theDocxCarriesTheCyrillicNames() throws Exception {
        byte[] docx = new DocxReportWriter().toBytes(builder.build(normalized(), CONTEXT).document());

        try (XWPFDocument document = new XWPFDocument(new ByteArrayInputStream(docx));
             XWPFWordExtractor text = new XWPFWordExtractor(document)) {
            assertThat(text.getText()).contains("СПИСОК СТУДЕНТІВ ГРУПИ 4КІ1", "Бондарчук Ярина Олегівна",
                    "Ковальчишин Тарас", "Гнатюк М.І.", "Завідувач відділення");
        }
    }

    private ReportParams normalized() {
        return builder.normalize(params(Map.of("groupId", GROUP.toString())), CONTEXT);
    }

    private ReportParams params(Map<String, String> raw) {
        return ReportParams.parse(builder.definition().params(), raw);
    }

    private static GroupInfo group(List<Integer> subgroups) {
        return new GroupInfo(GROUP, "4КІ1", 4, null, 1, 25, 1, CURATOR, null, true, subgroups);
    }

    private static <T> T block(ReportDocument document, Class<T> type) {
        return document.sections().getFirst().blocks().stream().filter(type::isInstance).map(type::cast)
                .findFirst().orElseThrow();
    }
}
