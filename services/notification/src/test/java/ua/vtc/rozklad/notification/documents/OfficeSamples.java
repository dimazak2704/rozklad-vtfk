package ua.vtc.rozklad.notification.documents;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.UncheckedIOException;
import org.apache.poi.ss.usermodel.Font;
import org.apache.poi.xssf.usermodel.XSSFCellStyle;
import org.apache.poi.xssf.usermodel.XSSFSheet;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;
import org.apache.poi.xwpf.usermodel.XWPFDocument;
import org.apache.poi.xwpf.usermodel.XWPFRun;

/** Real DOCX and XLSX files made with POI, set in Times New Roman like core's reports (synthetic text only). */
public final class OfficeSamples {

    public static final String FONT = "Times New Roman";

    private OfficeSamples() {
    }

    /** A DOCX with one paragraph per line. */
    public static byte[] docx(String... lines) {
        try (XWPFDocument document = new XWPFDocument(); ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            for (String line : lines) {
                XWPFRun run = document.createParagraph().createRun();
                run.setFontFamily(FONT);
                run.setFontSize(14);
                run.setText(line);
            }
            document.write(out);
            return out.toByteArray();
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    /** An XLSX with one sheet and one cell per line in column A. */
    public static byte[] xlsx(String... lines) {
        try (XSSFWorkbook workbook = new XSSFWorkbook(); ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            Font font = workbook.createFont();
            font.setFontName(FONT);
            font.setFontHeightInPoints((short) 12);
            XSSFCellStyle style = workbook.createCellStyle();
            style.setFont(font);
            XSSFSheet sheet = workbook.createSheet("Список");
            for (int i = 0; i < lines.length; i++) {
                var cell = sheet.createRow(i).createCell(0);
                cell.setCellValue(lines[i]);
                cell.setCellStyle(style);
            }
            sheet.setColumnWidth(0, 40 * 256);
            workbook.write(out);
            return out.toByteArray();
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }
}
