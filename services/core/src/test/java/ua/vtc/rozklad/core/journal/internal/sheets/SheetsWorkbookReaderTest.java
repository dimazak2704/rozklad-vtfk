package ua.vtc.rozklad.core.journal.internal.sheets;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.charset.Charset;
import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;
import org.apache.poi.ss.usermodel.CellStyle;
import org.apache.poi.ss.usermodel.Row;
import org.apache.poi.ss.usermodel.Sheet;
import org.apache.poi.ss.usermodel.Workbook;
import org.apache.poi.ss.util.CellRangeAddress;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;

class SheetsWorkbookReaderTest {

    private final SheetsWorkbookReader reader = new SheetsWorkbookReader();

    @Test
    void readsAnXlsxWithDateCellsMergedMonthsAndHiddenSheetsLeftOut() throws IOException {
        byte[] xlsx;
        try (Workbook workbook = new XSSFWorkbook(); ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            Sheet sheet = workbook.createSheet("СТП");
            Row months = sheet.createRow(0);
            months.createCell(2).setCellValue("Вересень");
            sheet.addMergedRegion(new CellRangeAddress(0, 0, 2, 4));
            Row header = sheet.createRow(1);
            header.createCell(1).setCellValue("ПІБ");
            CellStyle date = workbook.createCellStyle();
            date.setDataFormat(workbook.getCreationHelper().createDataFormat().getFormat("dd.mm.yyyy"));
            header.createCell(2).setCellValue(LocalDate.of(2026, 9, 3));
            header.getCell(2).setCellStyle(date);
            header.createCell(3).setCellValue(5.0);
            Row student = sheet.createRow(2);
            student.createCell(1).setCellValue("  Вербовенко Олег ");
            workbook.createSheet("Приховане");
            workbook.setSheetHidden(1, true);
            workbook.write(out);
            xlsx = out.toByteArray();
        }

        SheetsWorkbook workbook = reader.read(xlsx);

        assertThat(workbook.sheets()).extracting(SheetsWorkbook.Sheet::name).containsExactly("СТП");
        SheetsWorkbook.Sheet sheet = workbook.sheets().getFirst();
        assertThat(sheet.rows().getFirst()).containsExactly("", "", "Вересень", "Вересень", "Вересень");
        assertThat(sheet.cell(1, 2)).isEqualTo("03.09.2026");
        assertThat(sheet.cell(1, 3)).isEqualTo("5");
        assertThat(sheet.cell(2, 1)).isEqualTo("Вербовенко Олег");
        assertThat(sheet.cell(9, 9)).isEmpty();
    }

    @Test
    void readsUtf8AndWindows1251Csv() {
        String text = "ПІБ;01.09;\"04.09\"\nВербовенко Олег;5;н\n";

        assertThat(reader.read(text.getBytes(StandardCharsets.UTF_8)).sheets().getFirst().cell(1, 2)).isEqualTo("н");
        assertThat(reader.read(text.getBytes(Charset.forName("windows-1251"))).sheets().getFirst().cell(0, 0))
                .isEqualTo("ПІБ");
    }

    @Test
    void refusesEmptyTooLargeOdsAndBinaryFiles() throws IOException {
        assertCode(new byte[0], SheetsImportException.EMPTY);
        assertThatThrownBy(() -> reader.read(new byte[SheetsWorkbookReader.MAX_BYTES + 1]))
                .isInstanceOfSatisfying(SheetsImportException.class,
                        e -> assertThat(e.getStatusCode()).isEqualTo(HttpStatus.CONTENT_TOO_LARGE));
        byte[] ods = zip("mimetype", "application/vnd.oasis.opendocument.spreadsheet");
        assertThatThrownBy(() -> reader.read(ods)).isInstanceOfSatisfying(SheetsImportException.class, e -> {
            assertThat(e.code()).isEqualTo(SheetsImportException.FORMAT_UNSUPPORTED);
            assertThat(e.getBody().getDetail()).contains("xlsx");
        });
        assertCode(zip("word/document.xml", "<w/>"), SheetsImportException.FORMAT_UNSUPPORTED);
        assertCode(new byte[] {0x50, 0x4B, 0x03, 0x04, 1, 2, 3}, SheetsImportException.FILE_UNREADABLE);
        assertCode(new byte[] {0, 1, 2, 3, 4}, SheetsImportException.FORMAT_UNSUPPORTED);
        assertCode("   \n ; \n".getBytes(StandardCharsets.UTF_8), SheetsImportException.EMPTY);
    }

    @Test
    void refusesAZipBombBeforePoiOpensIt() throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        try (ZipOutputStream zip = new ZipOutputStream(out)) {
            zip.putNextEntry(new ZipEntry("xl/workbook.xml"));
            zip.write("<workbook/>".getBytes(StandardCharsets.UTF_8));
            zip.closeEntry();
            zip.putNextEntry(new ZipEntry("xl/worksheets/sheet1.xml"));
            byte[] zeros = new byte[1024 * 1024];
            for (int i = 0; i < 60; i++) {
                zip.write(zeros);
            }
            zip.closeEntry();
        }
        byte[] bomb = out.toByteArray();
        assertThat(bomb.length).isLessThan(300_000);

        assertThatThrownBy(() -> reader.read(bomb)).isInstanceOfSatisfying(SheetsImportException.class, e -> {
            assertThat(e.code()).isEqualTo(SheetsImportException.FILE_UNREADABLE);
            assertThat(e.getBody().getDetail()).contains("розпакування");
        });
    }

    private void assertCode(byte[] content, String code) {
        assertThatThrownBy(() -> reader.read(content))
                .isInstanceOfSatisfying(SheetsImportException.class, e -> assertThat(e.code()).isEqualTo(code));
    }

    private static byte[] zip(String name, String content) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        try (ZipOutputStream zip = new ZipOutputStream(out)) {
            zip.putNextEntry(new ZipEntry(name));
            zip.write(content.getBytes(StandardCharsets.UTF_8));
            zip.closeEntry();
        }
        return out.toByteArray();
    }
}
