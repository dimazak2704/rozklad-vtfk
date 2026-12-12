package ua.vtc.rozklad.core.reports.internal;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.LocalDate;
import java.time.YearMonth;
import java.time.format.DateTimeFormatter;
import java.time.format.DateTimeParseException;
import java.time.temporal.ChronoUnit;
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
import ua.vtc.rozklad.core.catalog.DisciplineRef;
import ua.vtc.rozklad.core.catalog.GroupInfo;
import ua.vtc.rozklad.core.catalog.TeacherInfo;
import ua.vtc.rozklad.core.contingent.ContingentQueries;
import ua.vtc.rozklad.core.contingent.GroupMember;
import ua.vtc.rozklad.core.contingent.StudentRef;
import ua.vtc.rozklad.core.curator.CuratorQueries;
import ua.vtc.rozklad.core.curator.ExcuseRange;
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
import ua.vtc.rozklad.core.reports.internal.GroupAbsenceReport.DisciplineHours;
import ua.vtc.rozklad.core.reports.internal.GroupAbsenceReport.Hours;
import ua.vtc.rozklad.core.reports.internal.GroupAbsenceReport.Line;
import ua.vtc.rozklad.core.reports.internal.GroupAbsenceReport.Student;
import ua.vtc.rozklad.core.reports.internal.GroupAbsenceReport.Totals;
import ua.vtc.rozklad.core.shared.error.FieldValidationException;
import ua.vtc.rozklad.core.shared.error.NotFoundException;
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
 * D-01 «Пропуски групи за місяць»: hours each student of a group missed over a period (a month by default), per
 * discipline, with the excused part (the mark's flag or a curator's excuse covering the date, DEC-14). Absences
 * come from {@link JournalQueries#absenceHours}, so its rules hold: cancelled or vanished pairs and «в» are not
 * counted, a pair held in several columns (a substitute's, a stream) counts once, and a subgroup pair only for the
 * students marked in it. Excuses come from {@link CuratorQueries#excuseRanges} (an excuse follows the student into
 * any group); their notes are never read.
 *
 * <p>The same model is the JSON of {@code GET /api/me/reports/absences} ({@link #report}) and the document (A4
 * landscape, a column per discipline). Reads: the group, its members, the absences, the excuses, the disciplines
 * and the curator: a fixed number of statements whatever the size of the group (AbsenceReportIT).
 */
@Component
public class AbsenceMonthlyBuilder implements ReportBuilder {

    public static final ReportKind KIND = ReportKind.of("group-absences");
    static final String GROUP_ID = "groupId";
    static final String FROM = "from";
    static final String TO = "to";

    /** Longest period of one report. */
    static final int MAX_DAYS = 366;

    static final String TO_BEFORE_FROM = "Кінець періоду раніше за його початок.";
    static final String TOO_LONG = "Період звіту — не довше за рік.";
    static final String OUT_OF_RANGE = "Дата поза допустимим діапазоном (2000–2100).";
    static final String MALFORMED = "Очікується дата у форматі РРРР-ММ-ДД.";

    private static final DateTimeFormatter DAY = DateTimeFormatter.ofPattern("dd.MM.yyyy");
    private static final ReportDefinition DEFINITION = new ReportDefinition(KIND, "Пропуски групи",
            "Години пропусків кожного студента групи за місяць чи період: за дисциплінами, поважні й неповажні.",
            ReportScope.GROUP, List.of(ReportFormat.XLSX, ReportFormat.DOCX, ReportFormat.PDF),
            List.of(ReportParam.required(GROUP_ID, ReportParamType.GROUP, "Група"),
                    ReportParam.optional(FROM, ReportParamType.DATE, "З"),
                    ReportParam.optional(TO, ReportParamType.DATE, "По")),
            Set.of(ReportChannel.ADMIN, ReportChannel.STAFF), false, ReportFormat.DOCX);

    private final CatalogQueries catalog;
    private final ContingentQueries contingent;
    private final JournalQueries journal;
    private final CuratorQueries curators;
    private final SignatoryReader signatories;

    public AbsenceMonthlyBuilder(CatalogQueries catalog, ContingentQueries contingent, JournalQueries journal,
                                 CuratorQueries curators, SignatoryReader signatories) {
        this.catalog = catalog;
        this.contingent = contingent;
        this.journal = journal;
        this.curators = curators;
        this.signatories = signatories;
    }

    @Override
    public ReportDefinition definition() {
        return DEFINITION;
    }

    /** The period defaults to the month of {@code from}, of {@code to} or of today (Kyiv). */
    @Override
    public ReportParams normalize(ReportParams params, ReportContext context) {
        Period period = Period.of(params.date(FROM).orElse(null), params.date(TO).orElse(null), context.today());
        return params.with(FROM, period.from()).with(TO, period.to());
    }

    @Override
    public ReportTarget target(ReportParams params, ReportContext context) {
        return ReportTarget.group(params.requireId(GROUP_ID));
    }

    @Override
    public BuiltReport build(ReportParams params, ReportContext context) {
        GroupAbsenceReport report = report(params.requireId(GROUP_ID),
                new Period(params.requireDate(FROM), params.requireDate(TO)), context.today());
        String code = report.group().code();
        String period = periodTitle(report);
        ReportDocument.Builder document = ReportDocument.builder("Пропуски " + code)
                .landscape()
                .title(Title.of("ВІДОМІСТЬ ОБЛІКУ ПРОПУСКІВ ЗАНЯТЬ", "групи " + code + " " + period))
                .keyValues(header(report))
                .table(table(report));
        if (!report.disciplines().isEmpty()) {
            document.paragraph(Paragraph.note("Дисципліни: " + report.disciplines().stream()
                    .map(d -> d.shortName() + " — " + d.name()).collect(Collectors.joining("; ")) + "."));
        }
        document.paragraph(Paragraph.note(report.totals().hours().total() == 0
                ? "За цей період у журналах групи пропусків немає."
                : "Поважні — пропуски з позначкою поважної причини або в дні довідки куратора. Скасовані пари й "
                        + "запізнення не враховано; пару в кількох стовпцях (заміна, потік) пораховано один раз."));
        document.signatures(signatures(report));
        String file = report.month() ? "Пропуски " + code + " за " + monthTitle(YearMonth.from(report.from()))
                : "Пропуски " + code + " " + DAY.format(report.from()) + "–" + DAY.format(report.to());
        return new BuiltReport(document.build(), file, revision(report));
    }

    /**
     * The report as JSON for the page.
     *
     * @throws NotFoundException the group does not exist
     */
    public GroupAbsenceReport report(UUID groupId, Period period, LocalDate today) {
        GroupInfo group = catalog.group(groupId).orElseThrow(() -> NotFoundException.of("Групу", groupId));
        List<GroupMember> members = contingent.members(groupId, period.from(), period.to());
        List<StudentAbsence> absences = members.isEmpty() ? List.of()
                : journal.absenceHours(groupId, period.from(), period.to());
        List<ExcuseRange> excuses = absences.isEmpty() ? List.of()
                : curators.excuseRanges(groupId, period.from(), period.to());
        Set<UUID> disciplineIds = absences.stream().map(StudentAbsence::disciplineId).collect(Collectors.toSet());
        Map<UUID, DisciplineRef> disciplines = disciplineIds.isEmpty() ? Map.of()
                : catalog.disciplineRefs(disciplineIds);
        TeacherInfo curator = group.curatorTeacherId() == null ? null
                : catalog.teacher(group.curatorTeacherId()).orElse(null);
        return assemble(group, curator, period, today, members, AbsenceTally.classify(absences, excuses),
                disciplines);
    }

    /** Pure assembly of the model (unit-tested without Spring). */
    static GroupAbsenceReport assemble(GroupInfo group, TeacherInfo curator, Period period, LocalDate today,
                                       List<GroupMember> members, List<Counted> counted,
                                       Map<UUID, DisciplineRef> disciplineRefs) {
        List<DisciplineRef> disciplines = counted.stream().map(c -> c.absence().disciplineId()).distinct()
                .map(id -> {
                    DisciplineRef ref = disciplineRefs.get(id);
                    if (ref == null) {
                        throw new IllegalStateException("An absence refers to a missing discipline: " + id);
                    }
                    return ref;
                })
                .sorted(Comparator.comparing(DisciplineRef::name, UkrainianText.collator())
                        .thenComparing(DisciplineRef::id))
                .toList();
        Map<UUID, AbsenceTally.Hours> byStudent = AbsenceTally.byStudent(counted);
        Map<UUID, Map<UUID, AbsenceTally.Hours>> byStudentAndDiscipline = AbsenceTally.byStudentAndDiscipline(counted);

        List<Line> lines = new ArrayList<>();
        for (Membership membership : memberships(members)) {
            UUID id = membership.student().id();
            Map<UUID, AbsenceTally.Hours> own = byStudentAndDiscipline.getOrDefault(id, Map.of());
            lines.add(new Line(student(membership.student()),
                    membership.from().isAfter(period.from()) ? membership.from() : null,
                    membership.to() != null && membership.to().isBefore(period.to()) ? membership.to() : null,
                    Hours.of(byStudent.getOrDefault(id, AbsenceTally.Hours.ZERO)), disciplineHours(disciplines, own)));
        }
        int withAbsences = (int) lines.stream().filter(line -> line.hours().total() > 0).count();
        Totals totals = new Totals(Hours.of(AbsenceTally.total(counted)),
                disciplineHours(disciplines, AbsenceTally.byDiscipline(counted)), lines.size(), withAbsences);
        return new GroupAbsenceReport(group.ref(), curator == null ? null : curator.ref(), period.from(),
                period.to(), today, period.isMonth(), disciplines, lines, totals);
    }

    private static List<DisciplineHours> disciplineHours(List<DisciplineRef> order,
                                                         Map<UUID, AbsenceTally.Hours> sums) {
        List<DisciplineHours> result = new ArrayList<>();
        for (DisciplineRef discipline : order) {
            AbsenceTally.Hours hours = sums.get(discipline.id());
            if (hours != null && hours.total() > 0) {
                result.add(new DisciplineHours(discipline.id(), hours.total(), hours.excused()));
            }
        }
        return result;
    }

    /** One entry per student in roster order, from the first span's start to the last span's end. */
    private static List<Membership> memberships(List<GroupMember> members) {
        Map<UUID, Membership> byStudent = new LinkedHashMap<>();
        members.stream().sorted(Comparator.comparing(GroupMember::student, StudentRef.ROSTER_ORDER))
                .forEach(member -> byStudent.merge(member.student().id(),
                        new Membership(member.student(), member.from(), member.to()), Membership::merge));
        return List.copyOf(byStudent.values());
    }

    private static Student student(StudentRef ref) {
        return new Student(ref.id(), ref.fullName(), ref.shortName());
    }

    private static KeyValueHeader header(GroupAbsenceReport report) {
        Map<String, String> values = new LinkedHashMap<>();
        values.put("Група", report.group().code() + ", " + report.group().course() + " курс");
        values.put("Куратор", report.curator() == null ? "не призначено" : report.curator().displayName());
        values.put("Період", DAY.format(report.from()) + " – " + DAY.format(report.to()));
        values.put("Станом на", DAY.format(report.today()));
        values.put("Студентів", String.valueOf(report.totals().students()));
        Hours hours = report.totals().hours();
        values.put("Пропущено", hours.total() + " год (поважні " + hours.excused() + ", неповажні "
                + hours.unexcused() + ")");
        return KeyValueHeader.of(values);
    }

    /** № · ПІБ · a column per discipline · Разом · Поважні · Неповажні; A4 landscape is 267 mm wide. */
    static Table table(GroupAbsenceReport report) {
        List<DisciplineRef> disciplines = report.disciplines();
        double perDiscipline = disciplines.isEmpty() ? 0 : Math.min(22, 145.0 / disciplines.size());
        Table.Builder table = Table.builder()
                .column(Column.number("№", 8))
                .column(Column.text("Прізвище, ім'я, по батькові", disciplines.isEmpty() ? 206 : 61));
        for (DisciplineRef discipline : disciplines) {
            table.column(Column.number(discipline.shortName(), perDiscipline));
        }
        table.column(Column.number("Разом", 16))
                .column(Column.number("Поважні", 18))
                .column(Column.number("Неповажні", 19));
        if (!disciplines.isEmpty()) {
            table.group("Пропущено годин за дисциплінами", 2, disciplines.size());
        }
        table.frozenColumns(2).fontSize(disciplines.size() > 8 ? 8 : 10);
        int number = 0;
        for (Line line : report.students()) {
            number++;
            List<Object> cells = new ArrayList<>();
            cells.add(number);
            cells.add(line.student().fullName() + membershipNote(line));
            addDisciplines(cells, disciplines, line.disciplines());
            addHours(cells, line.hours());
            boolean partial = line.joined() != null || line.left() != null;
            table.row(Row.styled(partial ? RowStyle.MUTED : RowStyle.NORMAL, cells.toArray()));
        }
        List<Object> total = new ArrayList<>();
        total.add(null);
        total.add("Разом по групі");
        addDisciplines(total, disciplines, report.totals().disciplines());
        Hours hours = report.totals().hours();
        total.add(hours.total());
        total.add(hours.excused());
        total.add(hours.unexcused());
        table.row(Row.styled(RowStyle.TOTAL, total.toArray()));
        return table.build();
    }

    private static String membershipNote(Line line) {
        List<String> notes = new ArrayList<>();
        if (line.joined() != null) {
            notes.add("у групі з " + DAY.format(line.joined()));
        }
        if (line.left() != null) {
            notes.add("до " + DAY.format(line.left()));
        }
        if (notes.isEmpty()) {
            return "";
        }
        String note = String.join(" ", notes);
        return " (" + (note.startsWith("до") ? "у групі " + note : note) + ")";
    }

    private static void addDisciplines(List<Object> cells, List<DisciplineRef> order, List<DisciplineHours> hours) {
        Map<UUID, Integer> byId = new HashMap<>();
        hours.forEach(h -> byId.put(h.disciplineId(), h.total()));
        order.forEach(discipline -> cells.add(byId.get(discipline.id())));
    }

    /** Zero hours print as an empty cell, so the eye finds the students who missed something. */
    private static void addHours(List<Object> cells, Hours hours) {
        cells.add(hours.total() == 0 ? null : hours.total());
        cells.add(hours.excused() == 0 ? null : hours.excused());
        cells.add(hours.unexcused() == 0 ? null : hours.unexcused());
    }

    private Signatures signatures(GroupAbsenceReport report) {
        List<Signatures.Signatory> list = new ArrayList<>();
        list.add(new Signatures.Signatory("Куратор групи",
                report.curator() == null ? "" : report.curator().shortName()));
        for (ReportSignatorySet.Line line : signatories.of(KIND)) {
            list.add(new Signatures.Signatory(line.getTitle(), line.getFullName()));
        }
        return new Signatures(list);
    }

    /** «за жовтень 2026 р.» or «з 01.10.2026 по 15.10.2026». */
    static String periodTitle(GroupAbsenceReport report) {
        return report.month() ? "за " + monthTitle(YearMonth.from(report.from()))
                : "з " + DAY.format(report.from()) + " по " + DAY.format(report.to());
    }

    private static String monthTitle(YearMonth month) {
        return TeacherTimesheetBuilder.monthTitle(month);
    }

    /** Equal data → equal revision: the period, the group, the curator and every line with its hours. */
    static String revision(GroupAbsenceReport report) {
        StringBuilder data = new StringBuilder().append(report.from()).append('|').append(report.to()).append('|')
                .append(report.today()).append('|').append(report.group()).append('|').append(report.curator());
        report.disciplines().forEach(d -> data.append('|').append(d));
        report.students().forEach(line -> data.append('|').append(line));
        try {
            byte[] hash = MessageDigest.getInstance("SHA-256").digest(data.toString().getBytes(StandardCharsets.UTF_8));
            return HexFormat.of().formatHex(hash, 0, 8);
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException("SHA-256 is part of every JDK", e);
        }
    }

    /**
     * The period of a report, both days inclusive.
     *
     * @param from first day
     * @param to   last day, not before {@code from}, at most {@value #MAX_DAYS} days after it
     */
    public record Period(LocalDate from, LocalDate to) {

        public Period {
            if (from == null || to == null || to.isBefore(from)) {
                throw new IllegalArgumentException("A period runs forward: " + from + " – " + to);
            }
        }

        /**
         * A period from the request: a missing end is filled with the month of the other end, or of today when
         * both are missing.
         *
         * @throws FieldValidationException the end is before the start, the period is longer than a year or a date
         *                                  is outside 2000–2100
         */
        public static Period of(LocalDate from, LocalDate to, LocalDate today) {
            LocalDate start = from;
            LocalDate end = to;
            if (start == null && end == null) {
                YearMonth month = YearMonth.from(today);
                start = month.atDay(1);
                end = month.atEndOfMonth();
            } else if (start == null) {
                start = YearMonth.from(end).atDay(1);
            } else if (end == null) {
                end = YearMonth.from(start).atEndOfMonth();
            }
            checkYear(FROM, start);
            checkYear(TO, end);
            if (end.isBefore(start)) {
                throw FieldValidationException.of(TO, TO_BEFORE_FROM);
            }
            if (ChronoUnit.DAYS.between(start, end) >= MAX_DAYS) {
                throw FieldValidationException.of(TO, TOO_LONG);
            }
            return new Period(start, end);
        }

        /** {@link #of} for query text; blank means absent. */
        public static Period parse(String from, String to, LocalDate today) {
            return of(date(FROM, from), date(TO, to), today);
        }

        /** Exactly one calendar month. */
        public boolean isMonth() {
            return from.getDayOfMonth() == 1 && YearMonth.from(from).atEndOfMonth().equals(to);
        }

        private static LocalDate date(String field, String text) {
            if (text == null || text.isBlank()) {
                return null;
            }
            try {
                return LocalDate.parse(text.strip());
            } catch (DateTimeParseException malformed) {
                throw FieldValidationException.of(field, MALFORMED);
            }
        }

        private static void checkYear(String field, LocalDate date) {
            if (date.getYear() < 2000 || date.getYear() > 2100) {
                throw FieldValidationException.of(field, OUT_OF_RANGE);
            }
        }
    }

    /** A student's stay in the group: the first span's start and the last span's end ({@code null} = still in). */
    private record Membership(StudentRef student, LocalDate from, LocalDate to) {

        Membership merge(Membership other) {
            LocalDate start = from.isBefore(other.from) ? from : other.from;
            LocalDate end = to == null || other.to == null ? null : (to.isAfter(other.to) ? to : other.to);
            return new Membership(student, start, end);
        }
    }
}
