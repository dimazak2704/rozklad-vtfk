package ua.vtc.rozklad.core.reports.internal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyCollection;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.io.ByteArrayInputStream;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.YearMonth;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import ua.vtc.rozklad.core.accounting.AccountingQueries;
import ua.vtc.rozklad.core.accounting.AccountingQueries.TeacherLesson;
import ua.vtc.rozklad.core.accounting.AccountingStatus;
import ua.vtc.rozklad.core.accounting.DisciplineProgress;
import ua.vtc.rozklad.core.catalog.CatalogQueries;
import ua.vtc.rozklad.core.catalog.DisciplineRef;
import ua.vtc.rozklad.core.catalog.Employment;
import ua.vtc.rozklad.core.catalog.GroupRef;
import ua.vtc.rozklad.core.catalog.TeacherInfo;
import ua.vtc.rozklad.core.reports.BuiltReport;
import ua.vtc.rozklad.core.reports.ReportChannel;
import ua.vtc.rozklad.core.reports.ReportContext;
import ua.vtc.rozklad.core.reports.ReportParams;
import ua.vtc.rozklad.core.reports.ReportSignatorySet;
import ua.vtc.rozklad.core.reports.ReportTarget;
import ua.vtc.rozklad.core.reports.internal.TeacherTimesheet.Day;
import ua.vtc.rozklad.core.reports.internal.TeacherTimesheet.Row;
import ua.vtc.rozklad.core.shared.error.FieldValidationException;
import ua.vtc.rozklad.core.shared.error.NotFoundException;
import ua.vtc.rozklad.core.timetable.LessonOrigin;
import ua.vtc.rozklad.officedocs.KeyValueHeader;
import ua.vtc.rozklad.officedocs.Paragraph;
import ua.vtc.rozklad.officedocs.ReportDocument;
import ua.vtc.rozklad.officedocs.RowStyle;
import ua.vtc.rozklad.officedocs.Signatures;
import ua.vtc.rozklad.officedocs.Table;
import ua.vtc.rozklad.officedocs.Title;
import ua.vtc.rozklad.officedocs.XlsxReportWriter;

/** D-04 «Табель викладача» on generated names: rows, days, totals equal to the ledger's lessons, the document. */
class TeacherTimesheetBuilderTest {

    private static final YearMonth NOVEMBER = YearMonth.of(2026, 11);
    private static final LocalDate TODAY = LocalDate.of(2026, 11, 20);
    private static final UUID TEACHER = UUID.fromString("0190f0a0-0000-7000-8000-0000000000c1");
    private static final UUID ACCOUNT = UUID.fromString("0190f0a0-0000-7000-8000-0000000000d1");
    private static final UUID SEMESTER = UUID.fromString("0190f0a0-0000-7000-8000-0000000000e1");
    private static final GroupRef KI1 = new GroupRef(UUID.fromString("0190f0a0-0000-7000-8000-0000000000a1"),
            "4КІ1", 4);
    private static final GroupRef KI2 = new GroupRef(UUID.fromString("0190f0a0-0000-7000-8000-0000000000a2"),
            "4КІ2", 4);
    private static final DisciplineRef OP = new DisciplineRef(UUID.fromString("0190f0a0-0000-7000-8000-0000000000b1"),
            "ОП", "Основи програмування", null);
    private static final DisciplineRef BD = new DisciplineRef(UUID.fromString("0190f0a0-0000-7000-8000-0000000000b2"),
            "БД", "Бази даних", null);
    private static final TeacherInfo TEACHER_INFO = new TeacherInfo(TEACHER, "Гнатюк", "Марта", "Іванівна",
            "Гнатюк М.І.", "Гнатюк М.І.", null, Employment.STAFF, true, ACCOUNT);
    private static final ReportContext STAFF = new ReportContext(ReportChannel.STAFF, ACCOUNT, "teacher", null, TODAY);
    private static final ReportContext ADMIN = new ReportContext(ReportChannel.ADMIN, UUID.randomUUID(), "admin",
            null, TODAY);

    private final CatalogQueries catalog = mock(CatalogQueries.class);
    private final AccountingQueries accounting = mock(AccountingQueries.class);
    private final SignatoryReader signatories = mock(SignatoryReader.class);
    private final TeacherTimesheetBuilder builder = new TeacherTimesheetBuilder(catalog, accounting, signatories);

    private final List<TeacherLesson> lessons = new ArrayList<>();

    @BeforeEach
    void data() {
        // 4КІ2 БД: два проведені дні і один попереду; 4КІ1 ОП: потокова пара, пара за розпорядженням, додаткова
        lessons.add(lesson(2, 1, KI2, BD, 0, null, LessonOrigin.TEMPLATE, true));
        lessons.add(lesson(2, 2, KI2, BD, 0, null, LessonOrigin.TEMPLATE, true));
        lessons.add(lesson(3, 1, KI1, OP, 0, UUID.randomUUID(), LessonOrigin.TEMPLATE, true));
        lessons.add(lesson(9, 3, KI2, BD, 0, null, LessonOrigin.CHANGE, true));
        lessons.add(lesson(12, 4, KI1, OP, 1, null, LessonOrigin.ADDITIONAL, true));
        lessons.add(lesson(25, 1, KI2, BD, 0, null, LessonOrigin.TEMPLATE, false));
        when(catalog.teacher(TEACHER)).thenReturn(Optional.of(TEACHER_INFO));
        when(catalog.teacherByAccount(ACCOUNT)).thenReturn(Optional.of(TEACHER_INFO));
        when(catalog.groupRefs(anyCollection())).thenReturn(Map.of(KI1.id(), KI1, KI2.id(), KI2));
        when(catalog.disciplineRefs(anyCollection())).thenReturn(Map.of(OP.id(), OP, BD.id(), BD));
        when(accounting.ledgerLessons(TEACHER, NOVEMBER)).thenAnswer(invocation -> List.copyOf(lessons));
        when(accounting.hoursPerPair()).thenReturn(2);
        when(accounting.progressOfGroups(eq(SEMESTER), anyCollection())).thenReturn(Map.of(
                KI2.id(), Map.of(BD.id(), new DisciplineProgress(KI2.id(), BD.id(), 60, 40, 20, 60,
                        AccountingStatus.ON_TRACK, LocalDate.of(2026, 12, 20)))));
        when(signatories.of(TeacherTimesheetBuilder.KIND)).thenReturn(List.of(
                new ReportSignatorySet.Line("Завідувач відділення", "П. Тестовий")));
    }

    @Test
    void rowsAreGroupDisciplineSubgroupWithDaysAndTheLedgersProgress() {
        TeacherTimesheet sheet = builder.timesheet(TEACHER, NOVEMBER, TODAY);

        assertThat(sheet.month()).isEqualTo("2026-11");
        assertThat(sheet.daysInMonth()).isEqualTo(30);
        assertThat(sheet.hoursPerPair()).isEqualTo(2);
        assertThat(sheet.teacher().id()).isEqualTo(TEACHER);
        assertThat(sheet.rows()).extracting(row -> row.group().code() + " " + row.discipline().shortName()
                + " " + row.subgroup()).containsExactly("4КІ1 ОП 0", "4КІ1 ОП 1", "4КІ2 БД 0");

        Row stream = sheet.rows().get(0);
        assertThat(stream.stream()).isTrue();
        assertThat(stream.progress()).as("no load item: outside the load").isNull();
        assertThat(stream.heldHours()).isEqualTo(2);

        Row extra = sheet.rows().get(1);
        assertThat(extra.additionalLessons()).isEqualTo(1);
        assertThat(extra.stream()).isFalse();

        Row bd = sheet.rows().get(2);
        assertThat(bd.lessons()).isEqualTo(4);
        assertThat(bd.heldHours()).isEqualTo(6);
        assertThat(bd.plannedHours()).isEqualTo(2);
        assertThat(bd.totalHours()).isEqualTo(8);
        assertThat(bd.changeLessons()).isEqualTo(1);
        assertThat(bd.days()).containsExactly(new Day(2, 4, 0, List.of(1, 2)), new Day(9, 2, 0, List.of(3)),
                new Day(25, 0, 2, List.of(1)));
        assertThat(bd.progress()).isEqualTo(new TeacherTimesheet.Progress(60, 40, 60, AccountingStatus.ON_TRACK));
    }

    @Test
    void totalsAreTheSumOfTheLedgersLessons() {
        TeacherTimesheet sheet = builder.timesheet(TEACHER, NOVEMBER, TODAY);

        int ended = lessons.stream().filter(TeacherLesson::ended).mapToInt(TeacherLesson::hours).sum();
        int ahead = lessons.stream().filter(lesson -> !lesson.ended()).mapToInt(TeacherLesson::hours).sum();
        assertThat(sheet.totals().heldHours()).isEqualTo(ended).isEqualTo(10);
        assertThat(sheet.totals().plannedHours()).isEqualTo(ahead).isEqualTo(2);
        assertThat(sheet.totals().lessons()).isEqualTo(6);
        assertThat(sheet.totals().changeLessons()).isEqualTo(1);
        assertThat(sheet.totals().additionalLessons()).isEqualTo(1);
        assertThat(sheet.rows().stream().mapToInt(Row::heldHours).sum()).isEqualTo(sheet.totals().heldHours());
        assertThat(sheet.totals().days()).extracting(Day::day).containsExactly(2, 3, 9, 12, 25);
        assertThat(sheet.totals().days().getFirst()).isEqualTo(new Day(2, 4, 0, List.of(1, 2)));
    }

    @Test
    void aMonthWithoutLessonsIsEmptyAndReadsNoNames() {
        lessons.clear();

        TeacherTimesheet sheet = builder.timesheet(TEACHER, NOVEMBER, TODAY);

        assertThat(sheet.rows()).isEmpty();
        assertThat(sheet.totals().totalHours()).isZero();
        assertThat(sheet.hoursPerPair()).as("from the setting when no lesson carries it").isEqualTo(2);
        verify(catalog, never()).groupRefs(any());
        verify(accounting, never()).progressOfGroups(any(), any());
    }

    @Test
    void anUnknownTeacherIsNotFound() {
        UUID unknown = UUID.randomUUID();
        when(catalog.teacher(unknown)).thenReturn(Optional.empty());

        assertThatThrownBy(() -> builder.timesheet(unknown, NOVEMBER, TODAY)).isInstanceOf(NotFoundException.class);
    }

    @Test
    void aLessonOfAnotherMonthIsAProgrammingError() {
        lessons.add(withDate(lesson(1, 1, KI1, OP, 0, null, LessonOrigin.TEMPLATE, true), LocalDate.of(2026, 12, 1)));

        assertThatThrownBy(() -> builder.timesheet(TEACHER, NOVEMBER, TODAY))
                .isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    void theMonthDefaultsToTodayAndTheTeacherToTheCallersOwn() {
        ReportParams params = builder.normalize(params(Map.of()), STAFF);

        assertThat(params.text("month")).contains("2026-11");
        assertThat(params.requireId("teacherId")).isEqualTo(TEACHER);
        assertThat(builder.target(params, STAFF)).isEqualTo(ReportTarget.teacher(TEACHER));
        ReportParams explicit = params(Map.of("teacherId", UUID.randomUUID().toString(), "month", "2026-10"));
        assertThat(builder.normalize(explicit, ADMIN)).isEqualTo(explicit);
    }

    @Test
    void anAccountWithoutATeacherMustNameOne() {
        assertThatThrownBy(() -> builder.normalize(params(Map.of("month", "2026-11")), ADMIN))
                .isInstanceOfSatisfying(FieldValidationException.class, error ->
                        assertThat(error.getMessage()).isNotBlank());
    }

    @Test
    void theDocumentHasADayGridAndATotalLine() throws Exception {
        BuiltReport report = builder.build(builder.normalize(params(Map.of()), STAFF), STAFF);
        ReportDocument document = report.document();

        assertThat(report.fileBaseName()).isEqualTo("Табель Гнатюк М.І. за листопад 2026 р.");
        assertThat(document.page().landscape()).isTrue();
        assertThat(block(document, Title.class).subtitles()).containsExactly("за листопад 2026 р.");
        assertThat(block(document, KeyValueHeader.class).entries()).extracting(KeyValueHeader.Entry::value)
                .containsExactly("Гнатюк Марта Іванівна", "20.11.2026", "10 год", "2");
        Table table = block(document, Table.class);
        assertThat(table.columns()).hasSize(3 + 30 + 2);
        assertThat(table.widthMm()).isLessThanOrEqualTo(document.page().contentWidthMm());
        assertThat(table.frozenColumns()).isEqualTo(3);
        assertThat(table.rows()).hasSize(4);
        var bdRow = table.rows().get(2).cells();
        assertThat(bdRow.get(1).value()).isEqualTo("4КІ2");
        assertThat(bdRow.get(2 + 2).value()).as("day 2").isEqualTo(BigDecimal.valueOf(4));
        assertThat(bdRow.get(2 + 25).value()).as("day 25 is ahead: not held").isNull();
        assertThat(bdRow.get(33).value()).isEqualTo(BigDecimal.valueOf(6));
        assertThat(bdRow.get(34).value()).isEqualTo("60 / 40");
        assertThat(table.rows().get(1).cells().get(1).value()).isEqualTo("4КІ1 (1)");
        assertThat(table.rows().get(0).cells().get(34).value()).isEqualTo("поза навантаженням");
        var total = table.rows().get(3);
        assertThat(total.style()).isEqualTo(RowStyle.TOTAL);
        assertThat(total.cells().get(33).value()).isEqualTo(BigDecimal.TEN);
        assertThat(document.sections().getFirst().blocks()).filteredOn(Paragraph.class::isInstance)
                .extracting(block -> ((Paragraph) block).text())
                .anySatisfy(text -> assertThat(text).contains("2 год"))
                .anySatisfy(text -> assertThat(text).contains("Потокова пара"));
        assertThat(block(document, Signatures.class).signatories()).containsExactly(
                new Signatures.Signatory("Викладач", "Гнатюк М.І."),
                new Signatures.Signatory("Завідувач відділення", "П. Тестовий"));

        byte[] xlsx = new XlsxReportWriter().toBytes(document);
        try (var workbook = new XSSFWorkbook(new ByteArrayInputStream(xlsx))) {
            assertThat(workbook.getNumberOfSheets()).isEqualTo(1);
        }
    }

    @Test
    void equalDataGivesAnEqualRevision() {
        String first = builder.build(builder.normalize(params(Map.of()), STAFF), STAFF).dataRevision();
        String again = builder.build(builder.normalize(params(Map.of()), STAFF), STAFF).dataRevision();
        lessons.removeLast();
        String changed = builder.build(builder.normalize(params(Map.of()), STAFF), STAFF).dataRevision();

        assertThat(again).isEqualTo(first);
        assertThat(changed).isNotEqualTo(first);
    }

    private static TeacherLesson lesson(int day, int pair, GroupRef group, DisciplineRef discipline, int subgroup,
                                        UUID stream, LessonOrigin origin, boolean ended) {
        return new TeacherLesson(UUID.randomUUID(), SEMESTER, NOVEMBER.atDay(day), pair, group.id(),
                discipline.id(), subgroup, stream, origin, ended, 2);
    }

    private static TeacherLesson withDate(TeacherLesson lesson, LocalDate date) {
        return new TeacherLesson(lesson.lessonId(), lesson.semesterId(), date, lesson.pair(), lesson.groupId(),
                lesson.disciplineId(), lesson.subgroup(), lesson.streamId(), lesson.origin(), lesson.ended(),
                lesson.hours());
    }

    private ReportParams params(Map<String, String> raw) {
        return ReportParams.parse(builder.definition().params(), raw);
    }

    private static <T> T block(ReportDocument document, Class<T> type) {
        return document.sections().getFirst().blocks().stream().filter(type::isInstance).map(type::cast)
                .findFirst().orElseThrow();
    }
}
