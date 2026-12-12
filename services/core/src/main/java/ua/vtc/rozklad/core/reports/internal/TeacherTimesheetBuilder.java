package ua.vtc.rozklad.core.reports.internal;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.LocalDate;
import java.time.YearMonth;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.UUID;
import java.util.stream.Collectors;
import org.springframework.stereotype.Component;
import ua.vtc.rozklad.core.accounting.AccountingQueries;
import ua.vtc.rozklad.core.accounting.AccountingQueries.TeacherLesson;
import ua.vtc.rozklad.core.accounting.DisciplineProgress;
import ua.vtc.rozklad.core.catalog.CatalogQueries;
import ua.vtc.rozklad.core.catalog.DisciplineRef;
import ua.vtc.rozklad.core.catalog.GroupRef;
import ua.vtc.rozklad.core.catalog.TeacherInfo;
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
import ua.vtc.rozklad.core.reports.internal.TeacherTimesheet.Day;
import ua.vtc.rozklad.core.reports.internal.TeacherTimesheet.Progress;
import ua.vtc.rozklad.core.reports.internal.TeacherTimesheet.Row;
import ua.vtc.rozklad.core.reports.internal.TeacherTimesheet.Totals;
import ua.vtc.rozklad.core.shared.error.FieldValidationException;
import ua.vtc.rozklad.core.shared.error.NotFoundException;
import ua.vtc.rozklad.core.shared.text.UkrainianText;
import ua.vtc.rozklad.core.timetable.LessonOrigin;
import ua.vtc.rozklad.officedocs.Column;
import ua.vtc.rozklad.officedocs.KeyValueHeader;
import ua.vtc.rozklad.officedocs.Paragraph;
import ua.vtc.rozklad.officedocs.ReportDocument;
import ua.vtc.rozklad.officedocs.RowStyle;
import ua.vtc.rozklad.officedocs.Signatures;
import ua.vtc.rozklad.officedocs.Table;
import ua.vtc.rozklad.officedocs.Title;

/**
 * D-04 «Табель викладача»: the hours one teacher taught in a month, straight from the accounting ledger
 * ({@link AccountingQueries#ledgerLessons}), so the totals are the ledger's: a group × discipline taught by one
 * teacher sums over the semester's months to the ledger's {@code fact}. Rows are group × discipline × subgroup with
 * the hours per day of the month, plus the ledger's semester plan / fact / forecast of the group × discipline.
 *
 * <p>The same model is the JSON of {@code GET /api/me/reports/timesheet} ({@link #timesheet}) and the document
 * (A4 landscape, a column per day). Reads: the teacher, the ledger's lessons (with today's bells), group and
 * discipline names in one batch each, and the ledger's progress once per semester touched, which itself reads the
 * lessons group by group: 16 statements for one group, one more per further group (TeacherTimesheetIT).
 */
@Component
public class TeacherTimesheetBuilder implements ReportBuilder {

    public static final ReportKind KIND = ReportKind.of("teacher-timesheet");
    static final String TEACHER_ID = "teacherId";
    static final String MONTH = "month";

    static final String TEACHER_REQUIRED = "Оберіть викладача: обліковий запис не повʼязано з викладачем.";

    private static final String[] MONTHS = {"січень", "лютий", "березень", "квітень", "травень", "червень",
            "липень", "серпень", "вересень", "жовтень", "листопад", "грудень"};
    private static final DateTimeFormatter DAY = DateTimeFormatter.ofPattern("dd.MM.yyyy");
    private static final ReportDefinition DEFINITION = new ReportDefinition(KIND, "Табель викладача",
            "Години, проведені викладачем за місяць, по днях і групах, як в обліку годин.", ReportScope.TEACHER,
            List.of(ReportFormat.XLSX, ReportFormat.DOCX, ReportFormat.PDF),
            List.of(ReportParam.optional(TEACHER_ID, ReportParamType.TEACHER, "Викладач"),
                    ReportParam.optional(MONTH, ReportParamType.MONTH, "Місяць")),
            Set.of(ReportChannel.ADMIN, ReportChannel.STAFF), false, ReportFormat.DOCX);

    private static final Comparator<Row> ROW_ORDER = Comparator
            .comparing((Row row) -> row.group().code(), UkrainianText.collator())
            .thenComparing(row -> row.discipline().shortName(), UkrainianText.collator())
            .thenComparingInt(Row::subgroup);

    private final CatalogQueries catalog;
    private final AccountingQueries accounting;
    private final SignatoryReader signatories;

    public TeacherTimesheetBuilder(CatalogQueries catalog, AccountingQueries accounting,
                                   SignatoryReader signatories) {
        this.catalog = catalog;
        this.accounting = accounting;
        this.signatories = signatories;
    }

    @Override
    public ReportDefinition definition() {
        return DEFINITION;
    }

    /**
     * The month defaults to the current one (Kyiv); the teacher to the caller's own teacher record. An admin without
     * a teacher record must name the teacher.
     */
    @Override
    public ReportParams normalize(ReportParams params, ReportContext context) {
        ReportParams normalized = params.has(MONTH) ? params
                : params.with(MONTH, YearMonth.from(context.today()).toString());
        if (normalized.has(TEACHER_ID)) {
            return normalized;
        }
        UUID own = catalog.teacherByAccount(context.accountId()).map(TeacherInfo::id)
                .orElseThrow(() -> FieldValidationException.of(TEACHER_ID, TEACHER_REQUIRED));
        return normalized.with(TEACHER_ID, own.toString());
    }

    @Override
    public ReportTarget target(ReportParams params, ReportContext context) {
        return ReportTarget.teacher(params.requireId(TEACHER_ID));
    }

    @Override
    public BuiltReport build(ReportParams params, ReportContext context) {
        UUID teacherId = params.requireId(TEACHER_ID);
        YearMonth month = params.month(MONTH).orElseThrow(() -> new IllegalStateException("month is absent"));
        TeacherInfo teacher = teacher(teacherId);
        TeacherTimesheet sheet = timesheet(teacher, month, context.today());
        String period = monthTitle(month);
        ReportDocument.Builder document = ReportDocument.builder("Табель " + teacher.shortName() + " " + month)
                .landscape()
                .title(Title.of("ТАБЕЛЬ ОБЛІКУ ГОДИН ВИКЛАДАЧА", "за " + period))
                .keyValues(header(teacher, sheet))
                .table(table(sheet));
        if (sheet.rows().isEmpty()) {
            document.paragraph(Paragraph.note("За цей місяць у розкладі немає пар викладача."));
        } else if (sheet.totals().plannedHours() > 0) {
            document.paragraph(Paragraph.note("Ще не проведено (за розкладом до кінця місяця): "
                    + sheet.totals().plannedHours() + " год. У днях місяця враховано лише проведені пари."));
        }
        if (sheet.rows().stream().anyMatch(Row::stream)) {
            document.paragraph(Paragraph.note("Потокова пара врахована в кожній групі потоку, як в обліку годин."));
        }
        document.signatures(signatures(teacher));
        return new BuiltReport(document.build(), "Табель " + teacher.shortName() + " за " + period,
                revision(sheet));
    }

    /**
     * The timesheet as JSON for the page.
     *
     * @throws NotFoundException the teacher does not exist
     */
    public TeacherTimesheet timesheet(UUID teacherId, YearMonth month, LocalDate today) {
        return timesheet(teacher(teacherId), month, today);
    }

    private TeacherTimesheet timesheet(TeacherInfo teacher, YearMonth month, LocalDate today) {
        List<TeacherLesson> lessons = accounting.ledgerLessons(teacher.id(), month);
        Set<UUID> groupIds = lessons.stream().map(TeacherLesson::groupId).collect(Collectors.toSet());
        Set<UUID> disciplineIds = lessons.stream().map(TeacherLesson::disciplineId).collect(Collectors.toSet());
        Map<UUID, GroupRef> groups = groupIds.isEmpty() ? Map.of() : catalog.groupRefs(groupIds);
        Map<UUID, DisciplineRef> disciplines = disciplineIds.isEmpty() ? Map.of()
                : catalog.disciplineRefs(disciplineIds);
        // the ledger already put the hours of a pair on every lesson; the setting is read only for an empty month
        int hoursPerPair = lessons.isEmpty() ? accounting.hoursPerPair() : lessons.getFirst().hours();
        return assemble(teacher, month, today, hoursPerPair, lessons, groups, disciplines, progress(lessons));
    }

    /** The ledger's rows of every (semester, group) the lessons touch: one call per semester. */
    private Map<ProgressKey, DisciplineProgress> progress(List<TeacherLesson> lessons) {
        Map<UUID, Set<UUID>> groupsBySemester = new LinkedHashMap<>();
        lessons.forEach(lesson -> groupsBySemester.computeIfAbsent(lesson.semesterId(), id -> new LinkedHashSet<>())
                .add(lesson.groupId()));
        Map<ProgressKey, DisciplineProgress> result = new HashMap<>();
        groupsBySemester.forEach((semesterId, groupIds) -> accounting.progressOfGroups(semesterId, groupIds)
                .forEach((groupId, byDiscipline) -> byDiscipline.forEach((disciplineId, progress) ->
                        result.put(new ProgressKey(semesterId, groupId, disciplineId), progress))));
        return result;
    }

    /** Pure assembly of the model from the ledger's lessons (unit-tested without Spring). */
    static TeacherTimesheet assemble(TeacherInfo teacher, YearMonth month, LocalDate today, int hoursPerPair,
                                     List<TeacherLesson> lessons, Map<UUID, GroupRef> groups,
                                     Map<UUID, DisciplineRef> disciplines,
                                     Map<ProgressKey, DisciplineProgress> progress) {
        Map<RowKey, List<TeacherLesson>> byRow = new LinkedHashMap<>();
        for (TeacherLesson lesson : lessons) {
            if (!YearMonth.from(lesson.date()).equals(month)) {
                throw new IllegalArgumentException("A lesson outside " + month + ": " + lesson.date());
            }
            byRow.computeIfAbsent(new RowKey(lesson.semesterId(), lesson.groupId(), lesson.disciplineId(),
                    lesson.subgroup()), key -> new ArrayList<>()).add(lesson);
        }
        List<Row> rows = new ArrayList<>();
        byRow.forEach((key, rowLessons) -> rows.add(row(key, rowLessons, groups, disciplines, progress)));
        rows.sort(ROW_ORDER);
        Totals totals = new Totals(lessons.size(), held(lessons), planned(lessons), count(lessons, LessonOrigin.CHANGE),
                additional(lessons), days(lessons));
        return new TeacherTimesheet(month.toString(), today, teacher.ref(), month.lengthOfMonth(), hoursPerPair,
                rows, totals);
    }

    private static Row row(RowKey key, List<TeacherLesson> lessons, Map<UUID, GroupRef> groups,
                           Map<UUID, DisciplineRef> disciplines, Map<ProgressKey, DisciplineProgress> progress) {
        GroupRef group = groups.get(key.groupId());
        DisciplineRef discipline = disciplines.get(key.disciplineId());
        if (group == null || discipline == null) {
            throw new IllegalStateException("A lesson refers to a missing group or discipline: " + key);
        }
        DisciplineProgress ledger = progress.get(new ProgressKey(key.semesterId(), key.groupId(),
                key.disciplineId()));
        Progress semester = ledger == null ? null
                : new Progress(ledger.plan(), ledger.fact(), ledger.forecast(), ledger.status());
        boolean stream = lessons.stream().anyMatch(lesson -> lesson.streamId() != null);
        return new Row(group, discipline, key.subgroup(), days(lessons), lessons.size(), held(lessons),
                planned(lessons), count(lessons, LessonOrigin.CHANGE), additional(lessons), stream, semester);
    }

    private static List<Day> days(Collection<TeacherLesson> lessons) {
        Map<Integer, List<TeacherLesson>> byDay = new TreeMap<>();
        lessons.forEach(lesson -> byDay.computeIfAbsent(lesson.date().getDayOfMonth(), day -> new ArrayList<>())
                .add(lesson));
        List<Day> days = new ArrayList<>();
        byDay.forEach((day, dayLessons) -> days.add(new Day(day, held(dayLessons), planned(dayLessons),
                dayLessons.stream().map(TeacherLesson::pair).sorted().toList())));
        return days;
    }

    private static int held(Collection<TeacherLesson> lessons) {
        return lessons.stream().filter(TeacherLesson::ended).mapToInt(TeacherLesson::hours).sum();
    }

    private static int planned(Collection<TeacherLesson> lessons) {
        return lessons.stream().filter(lesson -> !lesson.ended()).mapToInt(TeacherLesson::hours).sum();
    }

    private static int count(Collection<TeacherLesson> lessons, LessonOrigin origin) {
        return (int) lessons.stream().filter(lesson -> lesson.origin() == origin).count();
    }

    private static int additional(Collection<TeacherLesson> lessons) {
        return count(lessons, LessonOrigin.ADDITIONAL) + count(lessons, LessonOrigin.BLOCK);
    }

    private TeacherInfo teacher(UUID id) {
        return catalog.teacher(id).orElseThrow(() -> NotFoundException.of("Викладача", id));
    }

    private static KeyValueHeader header(TeacherInfo teacher, TeacherTimesheet sheet) {
        Map<String, String> values = new LinkedHashMap<>();
        values.put("Викладач", teacher.fullName());
        values.put("Станом на", DAY.format(sheet.today()));
        values.put("Проведено", sheet.totals().heldHours() + " год");
        values.put("Годин у парі", String.valueOf(sheet.hoursPerPair()));
        return KeyValueHeader.of(values);
    }

    /** № · Група · Дисципліна · a column per day (held hours) · Разом · План / факт семестру. */
    static Table table(TeacherTimesheet sheet) {
        int days = sheet.daysInMonth();
        // A4 альбомна: 267 мм між полями; 31 день × 5 мм
        Table.Builder table = Table.builder()
                .column(Column.number("№", 7))
                .column(Column.text("Група", 16))
                .column(Column.text("Дисципліна", 52));
        for (int day = 1; day <= days; day++) {
            table.column(Column.number(String.valueOf(day), 5));
        }
        table.column(Column.number("Разом", 13))
                .column(Column.text("План / факт семестру", 24))
                .group("Дні місяця, проведені години", 3, days)
                .frozenColumns(3)
                .fontSize(8);
        int number = 0;
        for (Row row : sheet.rows()) {
            number++;
            List<Object> cells = new ArrayList<>();
            cells.add(number);
            cells.add(row.group().code() + (row.subgroup() > 0 ? " (" + row.subgroup() + ")" : ""));
            cells.add(row.discipline().name());
            addDays(cells, row.days(), days);
            cells.add(row.heldHours());
            cells.add(row.progress() == null ? "поза навантаженням"
                    : row.progress().plan() + " / " + row.progress().fact());
            table.row(ua.vtc.rozklad.officedocs.Row.styled(RowStyle.NORMAL, cells.toArray()));
        }
        List<Object> total = new ArrayList<>();
        total.add(null);
        total.add("Разом");
        total.add(null);
        addDays(total, sheet.totals().days(), days);
        total.add(sheet.totals().heldHours());
        total.add(null);
        table.row(ua.vtc.rozklad.officedocs.Row.styled(RowStyle.TOTAL, total.toArray()));
        return table.build();
    }

    private static void addDays(List<Object> cells, List<Day> dayList, int days) {
        Map<Integer, Integer> held = dayList.stream().filter(day -> day.heldHours() > 0)
                .collect(Collectors.toMap(Day::day, Day::heldHours));
        for (int day = 1; day <= days; day++) {
            cells.add(held.get(day));
        }
    }

    private Signatures signatures(TeacherInfo teacher) {
        List<Signatures.Signatory> list = new ArrayList<>();
        list.add(new Signatures.Signatory("Викладач", teacher.shortName()));
        for (ReportSignatorySet.Line line : signatories.of(KIND)) {
            list.add(new Signatures.Signatory(line.getTitle(), line.getFullName()));
        }
        return new Signatures(list);
    }

    /** «листопад 2026 р.» */
    static String monthTitle(YearMonth month) {
        return MONTHS[month.getMonthValue() - 1] + " " + month.getYear() + " р.";
    }

    /** Equal data → equal revision: the month, the teacher, every row with its days and the ledger's progress. */
    static String revision(TeacherTimesheet sheet) {
        StringBuilder data = new StringBuilder().append(sheet.month()).append('|').append(sheet.today()).append('|')
                .append(sheet.teacher().id()).append('|').append(sheet.teacher().shortName());
        for (Row row : sheet.rows()) {
            data.append('|').append(row.group().id()).append(':').append(row.group().code()).append(':')
                    .append(row.discipline().id()).append(':').append(row.discipline().name()).append(':')
                    .append(row.subgroup()).append(':').append(row.progress());
            row.days().forEach(day -> data.append(':').append(day));
        }
        try {
            byte[] hash = MessageDigest.getInstance("SHA-256").digest(data.toString().getBytes(StandardCharsets.UTF_8));
            return HexFormat.of().formatHex(hash, 0, 8);
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException("SHA-256 is part of every JDK", e);
        }
    }

    /** One row of the timesheet. */
    record RowKey(UUID semesterId, UUID groupId, UUID disciplineId, int subgroup) {
    }

    /** One row of the ledger. */
    record ProgressKey(UUID semesterId, UUID groupId, UUID disciplineId) {
    }
}
