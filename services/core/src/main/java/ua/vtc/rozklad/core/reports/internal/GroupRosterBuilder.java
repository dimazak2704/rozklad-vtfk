package ua.vtc.rozklad.core.reports.internal;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.LocalDate;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.OptionalInt;
import java.util.Set;
import org.springframework.stereotype.Component;
import ua.vtc.rozklad.core.calendar.CalendarQueries;
import ua.vtc.rozklad.core.catalog.CatalogQueries;
import ua.vtc.rozklad.core.catalog.GroupInfo;
import ua.vtc.rozklad.core.catalog.TeacherInfo;
import ua.vtc.rozklad.core.contingent.ContingentQueries;
import ua.vtc.rozklad.core.contingent.StudentRef;
import ua.vtc.rozklad.core.contingent.SubgroupSpan;
import ua.vtc.rozklad.core.contingent.Subgroups;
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
import ua.vtc.rozklad.core.shared.error.NotFoundException;
import ua.vtc.rozklad.officedocs.Column;
import ua.vtc.rozklad.officedocs.KeyValueHeader;
import ua.vtc.rozklad.officedocs.Paragraph;
import ua.vtc.rozklad.officedocs.ReportDocument;
import ua.vtc.rozklad.officedocs.Signatures;
import ua.vtc.rozklad.officedocs.Table;
import ua.vtc.rozklad.officedocs.Title;

/**
 * D-05 «Список групи»: the students of a group on a date in roster order, with the default subgroup when the
 * group is split, the curator and the signatories ({@code report_signatory} of {@code group-roster}, printed after
 * the curator). Built while the request waits (a group has ≤ 40 students). Reads catalog, calendar and contingent
 * through their read APIs: 4 queries + 1 for the subgroups of a split group.
 */
@Component
public class GroupRosterBuilder implements ReportBuilder {

    public static final ReportKind KIND = ReportKind.of("group-roster");
    static final String GROUP_ID = "groupId";
    static final String DATE = "date";

    private static final DateTimeFormatter DAY = DateTimeFormatter.ofPattern("dd.MM.yyyy");
    private static final ReportDefinition DEFINITION = new ReportDefinition(KIND, "Список групи",
            "Студенти групи на обрану дату з підгрупами, куратором і підписами.", ReportScope.GROUP,
            List.of(ReportFormat.DOCX, ReportFormat.XLSX, ReportFormat.PDF),
            List.of(ReportParam.required(GROUP_ID, ReportParamType.GROUP, "Група"),
                    ReportParam.optional(DATE, ReportParamType.DATE, "Станом на")),
            Set.of(ReportChannel.ADMIN, ReportChannel.STAFF), false, ReportFormat.DOCX);

    private final CatalogQueries catalog;
    private final CalendarQueries calendar;
    private final ContingentQueries contingent;
    private final SignatoryService signatories;

    public GroupRosterBuilder(CatalogQueries catalog, CalendarQueries calendar, ContingentQueries contingent,
                              SignatoryService signatories) {
        this.catalog = catalog;
        this.calendar = calendar;
        this.contingent = contingent;
        this.signatories = signatories;
    }

    @Override
    public ReportDefinition definition() {
        return DEFINITION;
    }

    /** The date defaults to today (Kyiv). */
    @Override
    public ReportParams normalize(ReportParams params, ReportContext context) {
        return params.has(DATE) ? params : params.with(DATE, context.today());
    }

    @Override
    public ReportTarget target(ReportParams params, ReportContext context) {
        return ReportTarget.group(params.requireId(GROUP_ID));
    }

    @Override
    public BuiltReport build(ReportParams params, ReportContext context) {
        GroupInfo group = catalog.group(params.requireId(GROUP_ID))
                .orElseThrow(() -> NotFoundException.of("Групу", params.requireId(GROUP_ID)));
        LocalDate date = params.requireDate(DATE);
        List<StudentRef> students = contingent.studentsOn(group.id(), date);
        TeacherInfo curator = group.curatorTeacherId() == null ? null
                : catalog.teacher(group.curatorTeacherId()).orElse(null);
        boolean split = !group.subgroups().isEmpty();
        List<SubgroupSpan> assignments = split ? calendar.semesterOn(date)
                .map(semester -> contingent.subgroupAssignments(semester.id(), group.id()))
                .orElse(List.of()) : List.of();

        List<Line> lines = new ArrayList<>();
        for (StudentRef student : students) {
            OptionalInt subgroup = Subgroups.resolve(assignments, student.id(), null, date);
            lines.add(new Line(student, subgroup.isPresent() ? subgroup.getAsInt() : null));
        }

        String day = DAY.format(date);
        ReportDocument.Builder document = ReportDocument.builder("Список групи " + group.code())
                .title(Title.of("СПИСОК СТУДЕНТІВ ГРУПИ " + group.code(), "станом на " + day))
                .keyValues(header(group, curator, students.size()))
                .table(table(lines, split));
        if (lines.isEmpty()) {
            document.paragraph(Paragraph.note("На цю дату в групі немає студентів."));
        }
        document.signatures(signatures(curator));
        return new BuiltReport(document.build(), "Список групи " + group.code() + " на " + day,
                revision(group, date, curator, lines));
    }

    private static KeyValueHeader header(GroupInfo group, TeacherInfo curator, int count) {
        Map<String, String> values = new LinkedHashMap<>();
        values.put("Курс", String.valueOf(group.course()));
        values.put("Куратор", curator == null ? "не призначено" : curator.fullName());
        values.put("Кількість студентів", String.valueOf(count));
        return KeyValueHeader.of(values);
    }

    private static Table table(List<Line> lines, boolean split) {
        // ширина тексту на А4 книжковій: 170 мм
        Table.Builder table = Table.builder()
                .column(Column.number("№", 10))
                .column(Column.text("Прізвище, ім'я, по батькові", split ? 105 : 115));
        if (split) {
            table.column(Column.number("Підгрупа", 20));
        }
        table.column(Column.text("Примітка", split ? 35 : 45));
        int number = 0;
        for (Line line : lines) {
            number++;
            if (split) {
                table.row(number, line.student().fullName(), line.subgroup(), null);
            } else {
                table.row(number, line.student().fullName(), null);
            }
        }
        return table.build();
    }

    private Signatures signatures(TeacherInfo curator) {
        List<Signatures.Signatory> list = new ArrayList<>();
        list.add(new Signatures.Signatory("Куратор групи", curator == null ? "" : curator.shortName()));
        for (ReportSignatorySet.Line line : signatories.of(KIND)) {
            list.add(new Signatures.Signatory(line.getTitle(), line.getFullName()));
        }
        return new Signatures(list);
    }

    /** Equal data → equal revision: date, group, curator, students in order with their subgroups. */
    static String revision(GroupInfo group, LocalDate date, TeacherInfo curator, List<Line> lines) {
        StringBuilder data = new StringBuilder()
                .append(date).append('|').append(group.id()).append('|').append(group.code()).append('|')
                .append(curator == null ? "-" : curator.id() + ":" + curator.fullName());
        for (Line line : lines) {
            data.append('|').append(line.student().id()).append(':').append(line.student().fullName())
                    .append(':').append(line.subgroup());
        }
        try {
            byte[] hash = MessageDigest.getInstance("SHA-256").digest(data.toString().getBytes(StandardCharsets.UTF_8));
            return HexFormat.of().formatHex(hash, 0, 8);
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException("SHA-256 is part of every JDK", e);
        }
    }

    record Line(StudentRef student, Integer subgroup) {
    }
}
