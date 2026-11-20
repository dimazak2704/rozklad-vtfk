package ua.vtc.rozklad.officedocs;

import static org.assertj.core.api.Assertions.assertThat;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;
import org.apache.poi.xwpf.usermodel.XWPFDocument;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

/**
 * Writes the sample documents to files and opens them again from disk. With
 * {@code -Doffice-docs.samples=<dir>} the files are also kept in that directory, to be opened in Word, Excel or
 * LibreOffice by hand.
 */
class SampleDocumentsTest {

    static final String SAMPLES_PROPERTY = "office-docs.samples";

    @Test
    void samplesRoundTripThroughFiles(@TempDir Path temp) throws IOException {
        List<Path> written = new ArrayList<>();
        written.addAll(write(temp));
        String keep = System.getProperty(SAMPLES_PROPERTY);
        if (keep != null && !keep.isBlank()) {
            Path dir = Files.createDirectories(Path.of(keep));
            written.addAll(write(dir));
        }
        for (Path file : written) {
            assertThat(Files.size(file)).isPositive();
            try (InputStream in = Files.newInputStream(file)) {
                if (file.toString().endsWith(".docx")) {
                    try (XWPFDocument docx = new XWPFDocument(in)) {
                        assertThat(docx.getTables()).isNotEmpty();
                    }
                } else {
                    try (XSSFWorkbook workbook = new XSSFWorkbook(in)) {
                        assertThat(workbook.getNumberOfSheets()).isGreaterThanOrEqualTo(2);
                    }
                }
            }
        }
    }

    private static List<Path> write(Path dir) throws IOException {
        ReportDocument rating = Samples.ratingList(44);
        ReportDocument journal = journal();
        return List.of(
                write(new DocxReportWriter(), rating, dir.resolve("rating-list.docx")),
                write(new XlsxReportWriter(), rating, dir.resolve("rating-list.xlsx")),
                write(new DocxReportWriter(), journal, dir.resolve("group-journal.docx")),
                write(new XlsxReportWriter(), journal, dir.resolve("group-journal.xlsx")));
    }

    private static Path write(ReportWriter writer, ReportDocument document, Path file) throws IOException {
        try (OutputStream out = Files.newOutputStream(file)) {
            writer.write(document, out);
        }
        return file;
    }

    /** A per-group journal: a sheet per discipline with КП groups, «н» marks and a legend. */
    private static ReportDocument journal() {
        ReportDocument.Builder builder = ReportDocument.builder("Журнал групи 4КІ1").landscape()
                .legend(LegendEntry.symbol("н", "відсутність на занятті"))
                .legend(LegendEntry.fill(Fill.YELLOW, "оцінку змінено, причина в примітці"));
        String[] disciplines = {"Вища математика", "Об'єктно-орієнтоване програмування",
                "Комп'ютерні мережі: ч.1/2"};
        for (int d = 0; d < disciplines.length; d++) {
            Table.Builder table = Table.builder()
                    .column(Column.number("№", 8))
                    .column(Column.text("Студент", 55))
                    .group("КП-1", 2, 2)
                    .group("КП-2", 4, 2)
                    .column(Column.number("Оцінка", 18))
                    .column(Column.number("Пропуски, год", 22))
                    .column(Column.number("Оцінка", 18))
                    .column(Column.number("Пропуски, год", 22))
                    .column(Column.decimal("Семестрова", 25, 1))
                    .frozenColumns(2);
            for (int i = 1; i <= 25; i++) {
                Object grade = i % 7 == 0 ? Cell.of("н") : Cell.of(3 + (i + d) % 3);
                if (i == 5) {
                    grade = Cell.of(5).withFill(Fill.YELLOW).withComment("Виправлено після перескладання");
                }
                table.row(i, Samples.student(i), grade, i % 4 * 2, 3 + (i * 2 + d) % 3, i % 3 * 2,
                        3.5 + (i % 4) * 0.5);
            }
            builder.section(disciplines[d])
                    .title(Title.of("ЖУРНАЛ ОБЛІКУ УСПІШНОСТІ", disciplines[d]))
                    .keyValues(KeyValueHeader.of("Група", "4КІ1"))
                    .table(table.build())
                    .signatures(Signatures.of("Викладач", "Н. Ткаченко"));
        }
        return builder.build();
    }
}
