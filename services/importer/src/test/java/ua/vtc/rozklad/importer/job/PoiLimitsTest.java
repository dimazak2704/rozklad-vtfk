package ua.vtc.rozklad.importer.job;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.Random;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;
import java.util.zip.ZipOutputStream;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.Timeout;

/**
 * A package part over {@link PoiLimits#MAX_ENTRY_BYTES} unpacked is refused while the file is opened, as a
 * damaged file, before XmlBeans builds a tree several times its size; a real workbook still opens.
 */
class PoiLimitsTest {

    @BeforeAll
    static void limits() {
        PoiLimits.apply();
    }

    @Test
    @Timeout(60)
    void aSheetPartOverTheLimitIsADamagedFileNotAnOutOfMemoryError() throws IOException {
        byte[] file = withBigSheet(PoiLimits.MAX_ENTRY_BYTES + 1024 * 1024);

        assertThatThrownBy(() -> ExcelWorkbooks.open(file, "пошкоджено").close())
                .isInstanceOf(ImportParseException.class)
                .hasMessage("пошкоджено");
    }

    @Test
    void aNormalWorkbookOpens() throws IOException {
        try (var workbook = ExcelWorkbooks.open(withBigSheet(0), "пошкоджено")) {
            assertThat(workbook.getNumberOfSheets()).isEqualTo(1);
        }
    }

    /** A small valid workbook whose sheet XML gets {@code padding} bytes of hard-to-compress cell text. */
    private static byte[] withBigSheet(int padding) throws IOException {
        ByteArrayOutputStream plain = new ByteArrayOutputStream();
        try (XSSFWorkbook workbook = new XSSFWorkbook()) {
            workbook.createSheet("Розклад").createRow(0).createCell(0).setCellValue("x");
            workbook.write(plain);
        }
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        try (ZipInputStream in = new ZipInputStream(new ByteArrayInputStream(plain.toByteArray()));
             ZipOutputStream zip = new ZipOutputStream(out)) {
            ZipEntry entry;
            while ((entry = in.getNextEntry()) != null) {
                byte[] data = in.readAllBytes();
                if (entry.getName().equals("xl/worksheets/sheet1.xml") && padding > 0) {
                    String xml = new String(data, StandardCharsets.UTF_8);
                    data = xml.replace("</worksheet>", "<!--" + noise(padding) + "--></worksheet>")
                            .getBytes(StandardCharsets.UTF_8);
                }
                zip.putNextEntry(new ZipEntry(entry.getName()));
                zip.write(data);
                zip.closeEntry();
            }
        }
        return out.toByteArray();
    }

    private static String noise(int length) {
        Random random = new Random(7);
        StringBuilder text = new StringBuilder(length);
        for (int i = 0; i < length; i++) {
            text.append((char) ('a' + random.nextInt(26)));
        }
        return text.toString();
    }
}
