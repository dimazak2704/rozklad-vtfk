package ua.vtc.rozklad.officedocs;

import static org.assertj.core.api.Assertions.assertThat;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.time.LocalDate;
import java.util.List;
import org.apache.poi.ss.usermodel.BorderStyle;
import org.apache.poi.ss.usermodel.CellType;
import org.apache.poi.ss.usermodel.DateUtil;
import org.apache.poi.ss.usermodel.PrintSetup;
import org.apache.poi.ss.util.CellRangeAddress;
import org.apache.poi.ss.util.PaneInformation;
import org.apache.poi.xssf.usermodel.XSSFCell;
import org.apache.poi.xssf.usermodel.XSSFCellStyle;
import org.apache.poi.xssf.usermodel.XSSFRow;
import org.apache.poi.xssf.usermodel.XSSFSheet;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;
import org.junit.jupiter.api.Test;

class XlsxReportWriterTest {

    /** Watermark banner, title, subtitle, blank, two key-value lines, blank: the table header starts at row 7. */
    private static final int HEADER_ROW = 7;
    private static final int FIRST_DATA_ROW = HEADER_ROW + 2;

    private final XlsxReportWriter writer = new XlsxReportWriter();

    @Test
    void describesItsFormat() {
        assertThat(writer.extension()).isEqualTo("xlsx");
        assertThat(writer.mediaType()).isEqualTo(XlsxReportWriter.MEDIA_TYPE);
    }

    @Test
    void sectionAndLegendSheetsWithMetadata() throws IOException {
        try (XSSFWorkbook workbook = reopen(Samples.ratingList(20))) {
            assertThat(workbook.getNumberOfSheets()).isEqualTo(2);
            assertThat(workbook.getSheetName(0)).isEqualTo("Рейтинговий список 4КІ1");
            assertThat(workbook.getSheetName(1)).isEqualTo(XlsxReportWriter.LEGEND_SHEET);
            assertThat(workbook.getProperties().getCoreProperties().getTitle()).isEqualTo("Рейтинговий список 4КІ1");

            XSSFSheet legend = workbook.getSheetAt(1);
            assertThat(text(legend, 2, 0)).isEqualTo(Legends.SYMBOL_HEADER);
            assertThat(text(legend, 3, 1)).isEqualTo("У межах ліміту стипендії");
            assertThat(fill(legend.getRow(3).getCell(0))).isEqualTo(Fill.GREEN.rgb());
            assertThat(text(legend, 4, 0)).isEqualTo("н");
        }
    }

    @Test
    void headerBlocksAreMergedOverTheTableWidthWithCyrillicIntact() throws IOException {
        try (XSSFWorkbook workbook = reopen(Samples.ratingList(20))) {
            XSSFSheet sheet = workbook.getSheetAt(0);
            assertThat(text(sheet, 0, 0)).isEqualTo("ЧЕРНЕТКА");
            assertThat(text(sheet, 1, 0)).isEqualTo("РЕЙТИНГОВИЙ СПИСОК");
            assertThat(sheet.getRow(1).getCell(0).getCellStyle().getFont().getBold()).isTrue();
            assertThat(text(sheet, 2, 0)).isEqualTo("студентів групи 4КІ1");
            assertThat(merged(sheet)).contains(new CellRangeAddress(1, 1, 0, 5));
            assertThat(text(sheet, 4, 0)).isEqualTo("Група");
            // «Група» does not fit the 10 mm «№» column: the label spans two columns, the value the rest
            assertThat(text(sheet, 4, 2)).isEqualTo("4КІ1");
            assertThat(merged(sheet)).contains(new CellRangeAddress(4, 4, 0, 1), new CellRangeAddress(4, 4, 2, 5));
        }
    }

    @Test
    void groupedHeaderIsMergedFrozenAndRepeatedOnPrint() throws IOException {
        try (XSSFWorkbook workbook = reopen(Samples.ratingList(20))) {
            XSSFSheet sheet = workbook.getSheetAt(0);
            assertThat(text(sheet, HEADER_ROW, 0)).isEqualTo("№");
            assertThat(text(sheet, HEADER_ROW, 2)).isEqualTo("Успішність");
            assertThat(text(sheet, HEADER_ROW + 1, 2)).isEqualTo("Середній бал");
            assertThat(text(sheet, HEADER_ROW + 1, 3)).isEqualTo("Додаткові бали");
            assertThat(merged(sheet)).contains(
                    new CellRangeAddress(HEADER_ROW, HEADER_ROW + 1, 0, 0),
                    new CellRangeAddress(HEADER_ROW, HEADER_ROW, 2, 3),
                    new CellRangeAddress(HEADER_ROW, HEADER_ROW + 1, 5, 5));
            assertThat(fill(sheet.getRow(HEADER_ROW).getCell(0))).isEqualTo(Fill.LIGHT_GREY.rgb());

            PaneInformation pane = sheet.getPaneInformation();
            assertThat(pane.isFreezePane()).isTrue();
            assertThat(pane.getVerticalSplitPosition()).isEqualTo((short) 2);
            assertThat(pane.getHorizontalSplitPosition()).isEqualTo((short) FIRST_DATA_ROW);
            assertThat(sheet.getRepeatingRows()).isEqualTo(new CellRangeAddress(HEADER_ROW, HEADER_ROW + 1, -1, -1));
        }
    }

    @Test
    void cellsHoldRealNumbersAndDatesWithFormats() throws IOException {
        try (XSSFWorkbook workbook = reopen(Samples.ratingList(20))) {
            XSSFSheet sheet = workbook.getSheetAt(0);
            XSSFRow row = sheet.getRow(FIRST_DATA_ROW);
            assertThat(row.getCell(0).getCellType()).isEqualTo(CellType.NUMERIC);
            assertThat(row.getCell(0).getNumericCellValue()).isEqualTo(1.0);
            assertThat(row.getCell(1).getStringCellValue()).isEqualTo(Samples.student(1));
            assertThat(row.getCell(2).getNumericCellValue()).isEqualTo(4.49);
            assertThat(row.getCell(2).getCellStyle().getDataFormatString()).isEqualTo("0.00");
            assertThat(row.getCell(4).getNumericCellValue()).isEqualTo(89.75);
            assertThat(row.getCell(4).getCellStyle().getDataFormatString()).isEqualTo("0.000");
            XSSFCell date = row.getCell(5);
            assertThat(date.getCellType()).isEqualTo(CellType.NUMERIC);
            assertThat(DateUtil.isCellDateFormatted(date)).isTrue();
            assertThat(date.getLocalDateTimeCellValue().toLocalDate()).isEqualTo(LocalDate.of(2027, 1, 20));
            assertThat(date.getCellStyle().getDataFormatString()).isEqualTo(XlsxReportWriter.DATE_FORMAT);
            assertThat(row.getCell(1).getCellStyle().getFont().getFontName()).isEqualTo("Times New Roman");
        }
    }

    @Test
    void rowStylesFillsSeparatorsSectionsAndComments() throws IOException {
        try (XSSFWorkbook workbook = reopen(Samples.ratingList(20))) {
            XSSFSheet sheet = workbook.getSheetAt(0);
            assertThat(fill(sheet.getRow(FIRST_DATA_ROW).getCell(1))).isEqualTo(Fill.GREEN.rgb());
            assertThat(fill(sheet.getRow(FIRST_DATA_ROW + 4).getCell(1))).isNull();

            assertThat(sheet.getRow(FIRST_DATA_ROW + 3).getCell(0).getCellStyle().getBorderBottom())
                    .isEqualTo(BorderStyle.MEDIUM);
            assertThat(sheet.getRow(FIRST_DATA_ROW + 16).getCell(5).getCellStyle().getBorderBottom())
                    .isEqualTo(BorderStyle.MEDIUM);
            assertThat(sheet.getRow(FIRST_DATA_ROW + 4).getCell(0).getCellStyle().getBorderBottom())
                    .isEqualTo(BorderStyle.THIN);

            int sectionRow = FIRST_DATA_ROW + 20;
            assertThat(text(sheet, sectionRow, 0)).isEqualTo("Не допущені до рейтингу");
            assertThat(merged(sheet)).contains(new CellRangeAddress(sectionRow, sectionRow, 0, 5));
            assertThat(fill(sheet.getRow(sectionRow).getCell(0))).isEqualTo(Fill.GREY.rgb());

            XSSFCell muted = sheet.getRow(sectionRow + 1).getCell(1);
            assertThat(muted.getCellStyle().getFont().getItalic()).isTrue();
            assertThat(muted.getCellStyle().getFont().getXSSFColor().getARGBHex()).endsWith(Fonts.MUTED_COLOR);
            assertThat(sheet.getRow(sectionRow + 1).getCell(2).getCellType()).isEqualTo(CellType.BLANK);

            XSSFCell commented = sheet.getRow(FIRST_DATA_ROW + 2).getCell(2);
            assertThat(commented.getCellComment()).isNotNull();
            assertThat(commented.getCellComment().getString().getString()).isEqualTo("Перескладання 12.01.2027");
            assertThat(commented.getCellComment().getAuthor()).isEqualTo(XlsxReportWriter.COMMENT_AUTHOR);
        }
    }

    @Test
    void printSetupIsA4FittedToWidthWithTheWatermarkInTheHeader() throws IOException {
        try (XSSFWorkbook workbook = reopen(Samples.ratingList(20))) {
            XSSFSheet sheet = workbook.getSheetAt(0);
            PrintSetup print = sheet.getPrintSetup();
            assertThat(print.getPaperSize()).isEqualTo(PrintSetup.A4_PAPERSIZE);
            assertThat(print.getLandscape()).isTrue();
            assertThat(print.getFitWidth()).isEqualTo((short) 1);
            assertThat(print.getFitHeight()).isEqualTo((short) 0);
            assertThat(sheet.getFitToPage()).isTrue();
            assertThat(sheet.getHeader().getCenter()).contains("ЧЕРНЕТКА");
            assertThat(sheet.getFooter().getCenter()).contains("&P", "&N");

            XSSFSheet legend = workbook.getSheetAt(1);
            assertThat(legend.getHeader().getCenter()).isEmpty();
            assertThat(legend.getPrintSetup().getLandscape()).isFalse();
        }
    }

    @Test
    void columnWidthsFollowTheTableInMillimetres() throws IOException {
        try (XSSFWorkbook workbook = reopen(Samples.ratingList(5))) {
            XSSFSheet sheet = workbook.getSheetAt(0);
            assertThat(sheet.getColumnWidth(1)).isGreaterThan(sheet.getColumnWidth(0) * 4);
            assertThat(sheet.getColumnWidth(4)).isGreaterThan(sheet.getColumnWidth(0));
        }
    }

    @Test
    void sectionsBecomeSheetsWithSafeUniqueNames() throws IOException {
        Table table = Table.builder().column(Column.text("ПІБ", 60)).row("А").build();
        ReportDocument document = ReportDocument.builder("Журнал")
                .section("Основи програмування та алгоритмічні мови").table(table)
                .section("Основи програмування та алгоритмічні мови").table(table)
                .section("Фізика: ч.1/2").paragraph("Немає оцінок")
                .build();
        try (XSSFWorkbook workbook = reopen(document)) {
            List<String> names = List.of(workbook.getSheetName(0), workbook.getSheetName(1), workbook.getSheetName(2));
            assertThat(names).allSatisfy(name -> assertThat(name.length()).isLessThanOrEqualTo(31));
            assertThat(names.get(1)).endsWith(" (2)");
            assertThat(names.get(2)).isEqualTo("Фізика  ч.1 2");
            XSSFSheet empty = workbook.getSheetAt(2);
            assertThat(text(empty, 0, 0)).isEqualTo("Немає оцінок");
            assertThat(empty.getPaneInformation()).isNull();
        }
    }

    @Test
    void pageBreaksAndSignaturesOnASheet() throws IOException {
        Table table = Table.builder().column(Column.number("№", 10)).column(Column.text("ПІБ", 60))
                .column(Column.text("Підпис", 30)).column(Column.text("Примітка", 30)).row(1, "А", "", "").build();
        ReportDocument document = ReportDocument.builder("Список")
                .table(table)
                .pageBreak()
                .signatures(Signatures.of("Куратор групи", "О. Петренко"))
                .build();
        try (XSSFWorkbook workbook = reopen(document)) {
            XSSFSheet sheet = workbook.getSheetAt(0);
            assertThat(sheet.getRowBreaks()).containsExactly(2);
            int signatureRow = 4;
            assertThat(text(sheet, signatureRow, 0)).isEqualTo("Куратор групи");
            assertThat(text(sheet, signatureRow, 2)).isEqualTo(Signatures.LINE);
            assertThat(text(sheet, signatureRow, 3)).isEqualTo("О. Петренко");
            assertThat(merged(sheet)).contains(new CellRangeAddress(signatureRow, signatureRow, 0, 1));
        }
    }

    @Test
    void booleansAreWrittenAsUkrainianWords() throws IOException {
        Table table = Table.builder().column(Column.text("Допущено", 30)).row(true).row(false).build();
        try (XSSFWorkbook workbook = reopen(ReportDocument.builder("Допуск").table(table).build())) {
            XSSFSheet sheet = workbook.getSheetAt(0);
            assertThat(text(sheet, 1, 0)).isEqualTo("так");
            assertThat(text(sheet, 2, 0)).isEqualTo("ні");
        }
    }

    @Test
    void smallDocumentsUseXssfAndLargeOnesStream() {
        assertThat(XlsxReportWriter.streams(Samples.longList(XlsxReportWriter.STREAMING_THRESHOLD))).isFalse();
        assertThat(XlsxReportWriter.streams(Samples.longList(XlsxReportWriter.STREAMING_THRESHOLD + 1))).isTrue();
    }

    @Test
    void streamingTwoThousandRowsKeepsTypesFreezeAndComments() throws IOException {
        ReportDocument big = Samples.longList(2_000);
        assertThat(XlsxReportWriter.streams(big)).isTrue();
        try (XSSFWorkbook workbook = reopen(big)) {
            XSSFSheet sheet = workbook.getSheetAt(0);
            int header = 2;
            assertThat(text(sheet, header, 1)).isEqualTo("Студент");
            assertThat(sheet.getLastRowNum()).isEqualTo(header + 2_000);
            XSSFRow last = sheet.getRow(header + 2_000);
            assertThat(last.getCell(0).getNumericCellValue()).isEqualTo(2_000.0);
            assertThat(last.getCell(1).getStringCellValue()).isEqualTo(Samples.student(2_000));
            assertThat(DateUtil.isCellDateFormatted(last.getCell(3))).isTrue();
            assertThat(sheet.getPaneInformation().getHorizontalSplitPosition()).isEqualTo((short) (header + 1));
            assertThat(sheet.getRepeatingRows()).isEqualTo(new CellRangeAddress(header, header, -1, -1));
        }
    }

    @Test
    void streamingWritesCommentsAndMergesToo() throws IOException {
        Table.Builder table = Table.builder().column(Column.number("№", 10)).column(Column.text("ПІБ", 60))
                .group("Студент", 0, 2);
        for (int i = 1; i <= 1_500; i++) {
            table.row(i, i == 1_400 ? Cell.of(Samples.student(i)).withComment("переведено") : Samples.student(i));
        }
        ReportDocument big = ReportDocument.builder("Великий").table(table.build()).build();
        try (XSSFWorkbook workbook = reopen(big)) {
            XSSFSheet sheet = workbook.getSheetAt(0);
            assertThat(merged(sheet)).contains(new CellRangeAddress(0, 0, 0, 1));
            XSSFCell commented = sheet.getRow(2 + 1_399).getCell(1);
            assertThat(commented.getCellComment().getString().getString()).isEqualTo("переведено");
        }
    }

    private XSSFWorkbook reopen(ReportDocument document) throws IOException {
        return new XSSFWorkbook(new ByteArrayInputStream(writer.toBytes(document)));
    }

    private static String text(XSSFSheet sheet, int row, int column) {
        XSSFCell cell = sheet.getRow(row).getCell(column);
        return cell == null ? null : cell.getStringCellValue();
    }

    private static List<CellRangeAddress> merged(XSSFSheet sheet) {
        return sheet.getMergedRegions();
    }

    private static String fill(XSSFCell cell) {
        XSSFCellStyle style = cell.getCellStyle();
        if (style.getFillForegroundXSSFColor() == null) {
            return null;
        }
        String argb = style.getFillForegroundXSSFColor().getARGBHex();
        return argb.substring(argb.length() - 6);
    }
}
