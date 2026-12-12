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
import java.util.Set;
import java.util.UUID;
import org.apache.poi.ss.usermodel.DataFormatter;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import ua.vtc.rozklad.core.catalog.CatalogQueries;
import ua.vtc.rozklad.core.catalog.DisciplineRef;
import ua.vtc.rozklad.core.catalog.Employment;
import ua.vtc.rozklad.core.catalog.GroupInfo;
import ua.vtc.rozklad.core.catalog.TeacherInfo;
import ua.vtc.rozklad.core.contingent.ContingentQueries;
import ua.vtc.rozklad.core.contingent.GroupMember;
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
import ua.vtc.rozklad.core.reports.ReportSignatorySet;
import ua.vtc.rozklad.core.reports.ReportTarget;
import ua.vtc.rozklad.core.reports.internal.AbsenceMonthlyBuilder.Period;
import ua.vtc.rozklad.core.shared.error.FieldValidationException;
import ua.vtc.rozklad.core.shared.error.NotFoundException;
import ua.vtc.rozklad.officedocs.KeyValueHeader;
import ua.vtc.rozklad.officedocs.ReportDocument;
import ua.vtc.rozklad.officedocs.RowStyle;
import ua.vtc.rozklad.officedocs.Signatures;
import ua.vtc.rozklad.officedocs.Table;
import ua.vtc.rozklad.officedocs.Title;
import ua.vtc.rozklad.officedocs.XlsxReportWriter;

/**
 * D-01 «Пропуски групи» on generated names: the period defaults and limits, excused = mark flag ∪ curator excuse
 * (DEC-14), per-discipline sums, students who joined or left inside the period, the document and its revision.
 */
class AbsenceMonthlyBuilderTest {

    private static final LocalDate TODAY = LocalDate.of(2026, 11, 20);
    private static final LocalDate OCT_1 = LocalDate.of(2026, 10, 1);
    private static final LocalDate OCT_31 = LocalDate.of(2026, 10, 31);
    private static final UUID GROUP = UUID.fromString("0190f0a0-0000-7000-8000-0000000000a1");
    private static final UUID CURATOR = UUID.fromString("0190f0a0-0000-7000-8000-0000000000c1");
    private static final DisciplineRef STP = new DisciplineRef(
            UUID.fromString("0190f0a0-0000-7000-8000-0000000000d1"), "СТП", "Сучасні технології проєктування", null);
    private static final DisciplineRef BD = new DisciplineRef(
            UUID.fromString("0190f0a0-0000-7000-8000-0000000000d2"), "БД", "Бази даних", null);
    private static final StudentRef BONDAR = new StudentRef(UUID.fromString("0190f0a0-0000-7000-8000-000000000101"),
            "Бондарчук", "Ярина", "Олегівна");
    private static final StudentRef KOVAL = new StudentRef(UUID.fromString("0190f0a0-0000-7000-8000-000000000102"),
            "Ковальчишин", "Тарас", null);
    private static final StudentRef ANTON = new StudentRef(UUID.fromString("0190f0a0-0000-7000-8000-000000000103"),
            "Антонюк", "Дарина", null);
    private static final ReportContext CONTEXT = new ReportContext(ReportChannel.STAFF, UUID.randomUUID(),
            "krentsin", null, TODAY);

    private final CatalogQueries catalog = mock(CatalogQueries.class);
    private final ContingentQueries contingent = mock(ContingentQueries.class);
    private final JournalQueries journal = mock(JournalQueries.class);
    private final CuratorQueries curators = mock(CuratorQueries.class);
    private final SignatoryReader signatories = mock(SignatoryReader.class);
    private final AbsenceMonthlyBuilder builder = new AbsenceMonthlyBuilder(catalog, contingent, journal, curators,
            signatories);

    @BeforeEach
    void data() {
        when(catalog.group(GROUP)).thenReturn(Optional.of(new GroupInfo(GROUP, "4КІ1", 4, null, 1, 25, 1, CURATOR,
                null, true, List.of())));
        when(catalog.teacher(CURATOR)).thenReturn(Optional.of(new TeacherInfo(CURATOR, "Гнатюк", "Марта", "Іванівна",
                "Гнатюк М.І.", "Гнатюк М.І.", null, Employment.STAFF, true, null)));
        when(contingent.members(GROUP, OCT_1, OCT_31)).thenReturn(List.of(
                new GroupMember(KOVAL, LocalDate.of(2026, 9, 1), null),
                new GroupMember(BONDAR, LocalDate.of(2026, 9, 1), LocalDate.of(2026, 10, 20)),
                new GroupMember(ANTON, LocalDate.of(2026, 10, 12), null)));
        when(journal.absenceHours(GROUP, OCT_1, OCT_31)).thenReturn(List.of(
                absence(KOVAL, 5, 1, STP, false),
                absence(KOVAL, 6, 2, BD, false),
                absence(KOVAL, 14, 1, STP, true),          // поважна за позначкою
                absence(BONDAR, 7, 3, STP, false),          // у дні довідки
                absence(BONDAR, 9, 3, STP, false)));
        when(curators.excuseRanges(GROUP, OCT_1, OCT_31)).thenReturn(List.of(new ExcuseRange(UUID.randomUUID(),
                BONDAR.id(), UUID.randomUUID(), LocalDate.of(2026, 10, 7), LocalDate.of(2026, 10, 8),
                ExcuseReason.MEDICAL)));
        when(catalog.disciplineRefs(Set.of(STP.id(), BD.id()))).thenReturn(Map.of(STP.id(), STP, BD.id(), BD));
        when(signatories.of(AbsenceMonthlyBuilder.KIND)).thenReturn(List.of(
                new ReportSignatorySet.Line("Завідувач відділення", "П. Тестовий")));
    }

    @Test
    void thePeriodDefaultsToAMonth() {
        ReportParams none = builder.normalize(params(Map.of("groupId", GROUP.toString())), CONTEXT);
        assertThat(none.requireDate("from")).isEqualTo(LocalDate.of(2026, 11, 1));
        assertThat(none.requireDate("to")).isEqualTo(LocalDate.of(2026, 11, 30));
        assertThat(builder.target(none, CONTEXT)).isEqualTo(ReportTarget.group(GROUP));

        ReportParams onlyFrom = builder.normalize(params(Map.of("groupId", GROUP.toString(), "from", "2026-10-10")),
                CONTEXT);
        assertThat(onlyFrom.requireDate("to")).isEqualTo(OCT_31);
        ReportParams onlyTo = builder.normalize(params(Map.of("groupId", GROUP.toString(), "to", "2026-02-10")),
                CONTEXT);
        assertThat(onlyTo.requireDate("from")).isEqualTo(LocalDate.of(2026, 2, 1));
        assertThat(new Period(OCT_1, OCT_31).isMonth()).isTrue();
        assertThat(new Period(OCT_1, LocalDate.of(2026, 10, 30)).isMonth()).isFalse();
        assertThat(new Period(LocalDate.of(2026, 10, 2), LocalDate.of(2026, 11, 1)).isMonth()).isFalse();
    }

    @Test
    void aBackwardLongOrMalformedPeriodIsAFieldError() {
        assertThatThrownBy(() -> Period.of(OCT_31, OCT_1, TODAY)).isInstanceOf(FieldValidationException.class)
                .satisfies(e -> assertThat(((FieldValidationException) e).getErrors().getFirst().field())
                        .isEqualTo("to"));
        assertThatThrownBy(() -> Period.of(OCT_1, OCT_1.plusDays(366), TODAY))
                .isInstanceOf(FieldValidationException.class);
        assertThat(Period.of(OCT_1, OCT_1.plusDays(365), TODAY).to()).isEqualTo(OCT_1.plusDays(365));
        assertThatThrownBy(() -> Period.parse("2026-13-01", null, TODAY)).isInstanceOf(FieldValidationException.class)
                .satisfies(e -> assertThat(((FieldValidationException) e).getErrors().getFirst().field())
                        .isEqualTo("from"));
        assertThatThrownBy(() -> Period.parse("1999-12-01", null, TODAY))
                .isInstanceOf(FieldValidationException.class);
        assertThat(Period.parse(" ", "", TODAY)).isEqualTo(new Period(LocalDate.of(2026, 11, 1),
                LocalDate.of(2026, 11, 30)));
    }

    @Test
    void hoursAreSplitIntoExcusedByMarkOrExcuseAndSummedPerDiscipline() {
        GroupAbsenceReport report = builder.report(GROUP, new Period(OCT_1, OCT_31), TODAY);

        assertThat(report.month()).isTrue();
        assertThat(report.curator().shortName()).isEqualTo("Гнатюк М.І.");
        // за назвою: «Бази даних» перед «Сучасні технології…»
        assertThat(report.disciplines()).containsExactly(BD, STP);
        assertThat(report.students()).extracting(line -> line.student().fullName())
                .containsExactly("Антонюк Дарина", "Бондарчук Ярина Олегівна", "Ковальчишин Тарас");

        GroupAbsenceReport.Line anton = report.students().get(0);
        assertThat(anton.joined()).isEqualTo(LocalDate.of(2026, 10, 12));
        assertThat(anton.hours()).isEqualTo(new GroupAbsenceReport.Hours(0, 0));
        assertThat(anton.disciplines()).isEmpty();

        GroupAbsenceReport.Line bondar = report.students().get(1);
        assertThat(bondar.left()).isEqualTo(LocalDate.of(2026, 10, 20));
        assertThat(bondar.hours()).isEqualTo(new GroupAbsenceReport.Hours(4, 2));
        assertThat(bondar.hours().unexcused()).isEqualTo(2);

        GroupAbsenceReport.Line koval = report.students().get(2);
        assertThat(koval.joined()).isNull();
        assertThat(koval.left()).isNull();
        assertThat(koval.hours()).isEqualTo(new GroupAbsenceReport.Hours(6, 2));
        assertThat(koval.disciplines()).containsExactly(
                new GroupAbsenceReport.DisciplineHours(BD.id(), 2, 0),
                new GroupAbsenceReport.DisciplineHours(STP.id(), 4, 2));

        assertThat(report.totals().hours()).isEqualTo(new GroupAbsenceReport.Hours(10, 4));
        assertThat(report.totals().students()).isEqualTo(3);
        assertThat(report.totals().studentsWithAbsences()).isEqualTo(2);
        assertThat(report.totals().disciplines()).containsExactly(
                new GroupAbsenceReport.DisciplineHours(BD.id(), 2, 0),
                new GroupAbsenceReport.DisciplineHours(STP.id(), 8, 4));
    }

    @Test
    void aStudentWhoLeftAndCameBackIsOneLine() {
        when(contingent.members(GROUP, OCT_1, OCT_31)).thenReturn(List.of(
                new GroupMember(KOVAL, LocalDate.of(2026, 9, 1), LocalDate.of(2026, 10, 5)),
                new GroupMember(KOVAL, LocalDate.of(2026, 10, 15), null)));

        GroupAbsenceReport report = builder.report(GROUP, new Period(OCT_1, OCT_31), TODAY);

        assertThat(report.students()).singleElement().satisfies(line -> {
            assertThat(line.joined()).isNull();
            assertThat(line.left()).isNull();
        });
    }

    @Test
    void anEmptyGroupReadsNoAbsences() {
        when(contingent.members(GROUP, OCT_1, OCT_31)).thenReturn(List.of());

        GroupAbsenceReport report = builder.report(GROUP, new Period(OCT_1, OCT_31), TODAY);

        assertThat(report.students()).isEmpty();
        assertThat(report.totals().hours().total()).isZero();
        verify(journal, never()).absenceHours(any(), any(), any());
        verify(curators, never()).excuseRanges(any(), any(), any());
        verify(catalog, never()).disciplineRefs(any());
    }

    @Test
    void anUnknownGroupIsNotFound() {
        UUID missing = UUID.randomUUID();
        when(catalog.group(missing)).thenReturn(Optional.empty());

        assertThatThrownBy(() -> builder.report(missing, new Period(OCT_1, OCT_31), TODAY))
                .isInstanceOf(NotFoundException.class);
    }

    @Test
    void theDocumentHasAColumnPerDisciplineTotalsAndSignatures() {
        BuiltReport built = builder.build(october(), CONTEXT);
        ReportDocument document = built.document();

        assertThat(built.fileBaseName()).isEqualTo("Пропуски 4КІ1 за жовтень 2026 р.");
        assertThat(block(document, Title.class).subtitles()).containsExactly("групи 4КІ1 за жовтень 2026 р.");
        assertThat(block(document, KeyValueHeader.class).entries()).extracting(KeyValueHeader.Entry::value)
                .contains("01.10.2026 – 31.10.2026", "10 год (поважні 4, неповажні 6)");
        Table table = block(document, Table.class);
        assertThat(table.columns()).extracting(column -> column.header())
                .containsExactly("№", "Прізвище, ім'я, по батькові", "БД", "СТП", "Разом", "Поважні", "Неповажні");
        assertThat(table.widthMm()).isLessThanOrEqualTo(267);
        assertThat(table.rows()).hasSize(4);
        assertThat(table.rows().get(0).cells()).extracting(cell -> cell.value())
                .containsExactly(BigDecimal.ONE, "Антонюк Дарина (у групі з 12.10.2026)", null, null, null, null, null);
        assertThat(table.rows().get(0).style()).isEqualTo(RowStyle.MUTED);
        assertThat(table.rows().get(1).cells().get(1).value()).isEqualTo("Бондарчук Ярина Олегівна (у групі до 20.10.2026)");
        assertThat(table.rows().get(2).cells()).extracting(cell -> cell.value())
                .containsExactly(new BigDecimal(3), "Ковальчишин Тарас", BigDecimal.TWO, new BigDecimal(4),
                        new BigDecimal(6), BigDecimal.TWO, new BigDecimal(4));
        assertThat(table.rows().get(3).style()).isEqualTo(RowStyle.TOTAL);
        assertThat(table.rows().get(3).cells()).extracting(cell -> cell.value())
                .containsExactly(null, "Разом по групі", BigDecimal.TWO, new BigDecimal(8), BigDecimal.TEN,
                        new BigDecimal(4), new BigDecimal(6));
        assertThat(block(document, Signatures.class).signatories()).containsExactly(
                new Signatures.Signatory("Куратор групи", "Гнатюк М.І."),
                new Signatures.Signatory("Завідувач відділення", "П. Тестовий"));
    }

    @Test
    void aPartialPeriodIsNamedByItsDays() {
        LocalDate to = LocalDate.of(2026, 10, 15);
        when(contingent.members(GROUP, OCT_1, to)).thenReturn(List.of());
        ReportParams params = builder.normalize(params(Map.of("groupId", GROUP.toString(), "from", "2026-10-01",
                "to", "2026-10-15")), CONTEXT);

        BuiltReport built = builder.build(params, CONTEXT);

        assertThat(built.fileBaseName()).isEqualTo("Пропуски 4КІ1 01.10.2026–15.10.2026");
        assertThat(block(built.document(), Title.class).subtitles())
                .containsExactly("групи 4КІ1 з 01.10.2026 по 15.10.2026");
        assertThat(block(built.document(), Table.class).widthMm()).isLessThanOrEqualTo(267);
    }

    @Test
    void manyDisciplinesStillFitTheLandscapePage() {
        List<DisciplineRef> many = new java.util.ArrayList<>();
        List<StudentAbsence> absences = new java.util.ArrayList<>();
        for (int i = 0; i < 18; i++) {
            DisciplineRef d = new DisciplineRef(UUID.randomUUID(), "Д" + i, "Дисципліна " + i, null);
            many.add(d);
            absences.add(absence(KOVAL, 2 + i % 20, 1 + i % 4, d, false));
        }
        GroupAbsenceReport report = AbsenceMonthlyBuilder.assemble(
                new GroupInfo(GROUP, "4КІ1", 4, null, 1, 25, 1, null, null, true, List.of()), null,
                new Period(OCT_1, OCT_31), TODAY, List.of(new GroupMember(KOVAL, OCT_1, null)),
                AbsenceTally.classify(absences, List.of()),
                many.stream().collect(java.util.stream.Collectors.toMap(DisciplineRef::id, d -> d)));

        assertThat(AbsenceMonthlyBuilder.table(report).widthMm()).isLessThanOrEqualTo(267.01);
        assertThat(report.curator()).isNull();
    }

    @Test
    void theRevisionChangesOnlyWithTheData() {
        String first = builder.build(october(), CONTEXT).dataRevision();
        String again = builder.build(october(), CONTEXT).dataRevision();
        when(curators.excuseRanges(GROUP, OCT_1, OCT_31)).thenReturn(List.of());
        String unexcused = builder.build(october(), CONTEXT).dataRevision();

        assertThat(first).hasSize(16).isEqualTo(again).isNotEqualTo(unexcused);
    }

    @Test
    void theXlsxCarriesTheNamesAndHours() throws Exception {
        byte[] xlsx = new XlsxReportWriter().toBytes(builder.build(october(), CONTEXT).document());

        try (XSSFWorkbook workbook = new XSSFWorkbook(new ByteArrayInputStream(xlsx))) {
            StringBuilder text = new StringBuilder();
            DataFormatter formatter = new DataFormatter();
            workbook.getSheetAt(0).forEach(row -> row.forEach(cell -> text.append(formatter.formatCellValue(cell))
                    .append(' ')));
            assertThat(text.toString()).contains("ВІДОМІСТЬ ОБЛІКУ ПРОПУСКІВ ЗАНЯТЬ", "Ковальчишин Тарас",
                    "Разом по групі", "Неповажні");
        }
    }

    private ReportParams october() {
        return builder.normalize(params(Map.of("groupId", GROUP.toString(), "from", "2026-10-01")), CONTEXT);
    }

    private ReportParams params(Map<String, String> raw) {
        return ReportParams.parse(builder.definition().params(), raw);
    }

    private static StudentAbsence absence(StudentRef student, int day, int pair, DisciplineRef discipline,
                                          boolean excused) {
        return new StudentAbsence(student.id(), LocalDate.of(2026, 10, day), pair, discipline.id(), 2, excused);
    }

    private static <T> T block(ReportDocument document, Class<T> type) {
        return document.sections().getFirst().blocks().stream().filter(type::isInstance).map(type::cast)
                .findFirst().orElseThrow();
    }
}
