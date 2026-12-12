package ua.vtc.rozklad.core.classroom.internal;

import java.util.UUID;
import org.springframework.stereotype.Service;
import ua.vtc.rozklad.core.classroom.ClassroomProvider;
import ua.vtc.rozklad.core.classroom.CourseState;
import ua.vtc.rozklad.core.classroom.internal.ClassroomDtos.LinkDto;
import ua.vtc.rozklad.core.classroom.internal.ClassroomDtos.RowDto;
import ua.vtc.rozklad.core.classroom.internal.ClassroomService.GroupRows;
import ua.vtc.rozklad.core.shared.security.CurrentUser;
import ua.vtc.rozklad.officedocs.Column;
import ua.vtc.rozklad.officedocs.DocxReportWriter;
import ua.vtc.rozklad.officedocs.KeyValueHeader;
import ua.vtc.rozklad.officedocs.Paragraph;
import ua.vtc.rozklad.officedocs.ReportDocument;
import ua.vtc.rozklad.officedocs.Table;
import ua.vtc.rozklad.officedocs.Title;
import ua.vtc.rozklad.officedocs.XlsxReportWriter;

/**
 * «Експорт для куратора»: the group's classes as a table «Дисципліна · Викладач · Клас · Код · Посилання» in XLSX
 * or PDF (office-docs; the PDF from the DOCX through notification's converter). Group-level data only: no student
 * is in the document. Demo classes are marked so nobody hands out sample codes.
 */
@Service
public class ClassroomExports {

    static final String NOT_CREATED = "не створено";

    private final ClassroomService classrooms;
    private final ClassroomPdfConverter converter;
    private final XlsxReportWriter xlsx = new XlsxReportWriter();
    private final DocxReportWriter docx = new DocxReportWriter();

    ClassroomExports(ClassroomService classrooms, ClassroomPdfConverter converter) {
        this.classrooms = classrooms;
        this.converter = converter;
    }

    /** A file to download. */
    public record ExportFile(String fileName, String mediaType, byte[] content) {
    }

    public ExportFile xlsx(CurrentUser user, UUID groupId, UUID semesterId) {
        GroupRows rows = classrooms.exportRows(user, groupId, semesterId);
        return new ExportFile(fileName(rows, "xlsx"), xlsx.mediaType(), xlsx.toBytes(document(rows)));
    }

    public ExportFile pdf(CurrentUser user, UUID groupId, UUID semesterId) {
        GroupRows rows = classrooms.exportRows(user, groupId, semesterId);
        return new ExportFile(fileName(rows, "pdf"), "application/pdf",
                converter.toPdf(docx.toBytes(document(rows))));
    }

    static ReportDocument document(GroupRows rows) {
        String code = rows.group().code();
        Table.Builder table = Table.builder()
                .column(Column.number("№", 10))
                .column(Column.text("Дисципліна", 62))
                .column(Column.text("Викладач", 34))
                .column(Column.text("Клас", 70))
                .column(Column.text("Код", 22))
                .column(Column.text("Посилання", 70))
                .frozenColumns(2);
        int number = 0;
        boolean demo = false;
        for (RowDto row : rows.rows()) {
            LinkDto link = row.link();
            demo |= link != null && link.provider() == ClassroomProvider.FAKE;
            table.row(++number, row.discipline().name(),
                    link == null || link.teacher() == null || link.teacher().shortName() == null ? ""
                            : link.teacher().shortName(),
                    link == null ? NOT_CREATED : link.name(),
                    link == null ? "" : codeText(link),
                    link == null || link.alternateLink() == null ? "" : link.alternateLink());
        }
        ReportDocument.Builder document = ReportDocument.builder("Класи Google Classroom " + code)
                .landscape()
                .title(Title.of("КЛАСИ GOOGLE CLASSROOM ГРУПИ " + code,
                        rows.semester().name() + ", " + rows.semester().years() + " навчальний рік"));
        if (rows.group().curatorShortName() != null) {
            document.keyValues(KeyValueHeader.of("Куратор", rows.group().curatorShortName()));
        }
        document.table(table.build());
        if (rows.rows().isEmpty()) {
            document.paragraph(Paragraph.note("У групи немає журналів у цьому семестрі."));
        }
        if (demo) {
            document.paragraph(Paragraph.note("Демо-Classroom: класи й коди — зразки стенда, у Google їх немає."));
        }
        document.paragraph(Paragraph.note("Студент приєднується до класу кодом на classroom.google.com "
                + "(«+» → «Приєднатися до класу») зі свого акаунта коледжу."));
        return document.build();
    }

    private static String codeText(LinkDto link) {
        if (link.enrollmentCode() != null) {
            return link.enrollmentCode();
        }
        return link.state() == CourseState.PROVISIONED ? "клас ще не активний" : "немає коду";
    }

    private static String fileName(GroupRows rows, String extension) {
        return "Класи Classroom " + rows.group().code() + "." + extension;
    }
}
