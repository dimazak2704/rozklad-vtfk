package ua.vtc.rozklad.core.contingent.internal.roster;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.List;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;
import org.apache.poi.poifs.crypt.EncryptionInfo;
import org.apache.poi.poifs.crypt.EncryptionMode;
import org.apache.poi.poifs.crypt.Encryptor;
import org.apache.poi.poifs.filesystem.POIFSFileSystem;
import org.apache.poi.ss.usermodel.Sheet;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.http.HttpStatus;

/** The reader on the eight synthetic messy lists and on files it must refuse. */
class RosterWorkbookReaderTest {

    private final RosterWorkbookReader reader = new RosterWorkbookReader();

    @ParameterizedTest
    @CsvSource({
            "01-clean-split.xlsx, XLSX, Аркуш1, 15",
            "02-pib-extra-columns.xlsx, XLSX, 4КІ1, 12",
            "03-no-header.xlsx, XLSX, Аркуш1, 9",
            "04-two-groups-one-sheet.xlsx, XLSX, Списки, 17",
            "05-group-column-first-name-first.xlsx, XLSX, Студенти, 9",
            "07-office-header-footer.xlsx, XLSX, Контингент, 19",
            "08-cp1251-semicolon.csv, CSV, CSV, 9"})
    void readsTheMessyLists(String file, RosterWorkbook.Format format, String sheet, int rows) {
        RosterWorkbook workbook = reader.read(RosterFixtures.read(file));

        assertThat(workbook.format()).isEqualTo(format);
        assertThat(workbook.sheets()).extracting(RosterWorkbook.Sheet::name).containsExactly(sheet);
        assertThat(workbook.sheets().getFirst().rows()).hasSize(rows);
    }

    @Test
    void keepsRowNumbersAndFormatsValuesAsTheSpreadsheetShowsThem() {
        RosterWorkbook.Sheet clean = reader.read(RosterFixtures.read("01-clean-split.xlsx")).sheets().getFirst();
        RosterFixtures.Person first = RosterFixtures.people(1, 12).getFirst();
        // рядок 2 порожній, але номери рядків збігаються з Excel
        assertThat(clean.blank(2)).isTrue();
        assertThat(clean.cell(4, 1)).isEqualTo(first.last());
        assertThat(clean.cell(4, 0)).isEqualTo("1");

        RosterWorkbook.Sheet extra = reader.read(RosterFixtures.read("02-pib-extra-columns.xlsx")).sheets().getFirst();
        assertThat(extra.cell(3, 2)).matches("\\d{2}\\.\\d{2}\\.2008");
        // залікова числом — без «.0» і без експоненти
        assertThat(extra.cell(3, 4)).isEqualTo(RosterFixtures.people(2, 10).getFirst().recordBook());
    }

    @Test
    void legacyXlsSkipsVeryHiddenSheetsAndReadsCachedFormulaResults() {
        RosterWorkbook workbook = reader.read(RosterFixtures.read("06-legacy-multi-sheet.xls"));

        assertThat(workbook.format()).isEqualTo(RosterWorkbook.Format.XLS);
        assertThat(workbook.sheets()).extracting(RosterWorkbook.Sheet::name).containsExactly("Пояснення", "4КІ2");
        RosterWorkbook.Sheet list = workbook.sheets().get(1);
        assertThat(list.cell(2, 0)).isEqualTo("1");
        assertThat(list.cell(8, 0)).isEqualTo("7");
    }

    @Test
    void decodesWindows1251CsvWithQuotes() {
        RosterWorkbook.Sheet csv = reader.read(RosterFixtures.read("08-cp1251-semicolon.csv")).sheets().getFirst();

        assertThat(csv.rows().getFirst()).containsExactly("ПІБ", "Група", "№ залікової", "Підгрупа");
        assertThat(csv.cell(2, 0)).isEqualTo(RosterFixtures.people(9, 8).getFirst().full());
    }

    @Test
    void readsUtf8CsvWithBomAndCommas() {
        byte[] bom = {(byte) 0xEF, (byte) 0xBB, (byte) 0xBF};
        byte[] text = "ПІБ,Група\n\"Липодюк Олег Петрович\",4КІ1\n".getBytes(StandardCharsets.UTF_8);
        byte[] content = new byte[bom.length + text.length];
        System.arraycopy(bom, 0, content, 0, bom.length);
        System.arraycopy(text, 0, content, bom.length, text.length);

        RosterWorkbook.Sheet csv = reader.read(content).sheets().getFirst();

        assertThat(csv.rows()).containsExactly(List.of("ПІБ", "Група"), List.of("Липодюк Олег Петрович", "4КІ1"));
    }

    @Test
    void readsPastedRowsSeparatedByTabs() {
        RosterWorkbook workbook = reader.readText("ПІБ\tПідгрупа\r\nЛиподюк Олег Петрович\t2\n\n");

        assertThat(workbook.format()).isEqualTo(RosterWorkbook.Format.TEXT);
        assertThat(workbook.format().hasSheets()).isFalse();
        assertThat(workbook.sheets().getFirst().rows())
                .containsExactly(List.of("ПІБ", "Підгрупа"), List.of("Липодюк Олег Петрович", "2"));
    }

    @Test
    void refusesEmptyInput() {
        assertCode(() -> reader.read(new byte[0]), RosterImportException.EMPTY, HttpStatus.UNPROCESSABLE_CONTENT);
        assertCode(() -> reader.readText("  \n"), RosterImportException.EMPTY, HttpStatus.UNPROCESSABLE_CONTENT);
        assertCode(() -> reader.read(";;;\n;;\n".getBytes(StandardCharsets.UTF_8)), RosterImportException.EMPTY,
                HttpStatus.UNPROCESSABLE_CONTENT);
    }

    @Test
    void refusesOdsWithAHint() throws IOException {
        byte[] ods = zip(new String[] {"mimetype", "application/vnd.oasis.opendocument.spreadsheet"},
                new String[] {"content.xml", "<office:document-content/>"});

        assertThatThrownBy(() -> reader.read(ods))
                .isInstanceOfSatisfying(RosterImportException.class, e -> {
                    assertThat(e.code()).isEqualTo(RosterImportException.FORMAT_UNSUPPORTED);
                    assertThat(e.getBody().getDetail()).contains("ODS").contains(".xlsx");
                });
    }

    @Test
    void refusesOtherPackagesAndBinaryFiles() throws IOException {
        byte[] docx = zip(new String[] {"word/document.xml", "<w:document/>"});
        assertCode(() -> reader.read(docx), RosterImportException.FORMAT_UNSUPPORTED,
                HttpStatus.UNPROCESSABLE_CONTENT);

        byte[] png = {(byte) 0x89, 'P', 'N', 'G', 0x0D, 0x0A, 0x1A, 0x0A, 0, 0, 0, 0x0D};
        assertCode(() -> reader.read(png), RosterImportException.FORMAT_UNSUPPORTED, HttpStatus.UNPROCESSABLE_CONTENT);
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
            for (int i = 0; i < 40; i++) {
                zip.write(zeros);
            }
            zip.closeEntry();
        }
        byte[] bomb = out.toByteArray();
        assertThat(bomb.length).isLessThan(200_000);

        assertThatThrownBy(() -> reader.read(bomb))
                .isInstanceOfSatisfying(RosterImportException.class, e -> {
                    assertThat(e.code()).isEqualTo(RosterImportException.FILE_UNREADABLE);
                    assertThat(e.getBody().getDetail()).contains("розпакування");
                });
    }

    @Test
    void refusesADamagedWorkbook() {
        byte[] whole = RosterFixtures.read("01-clean-split.xlsx");
        byte[] cut = Arrays.copyOf(whole, whole.length / 2);

        assertCode(() -> reader.read(cut), RosterImportException.FILE_UNREADABLE, HttpStatus.UNPROCESSABLE_CONTENT);
    }

    @Test
    void refusesAPasswordProtectedWorkbook() throws Exception {
        byte[] plain = RosterFixtures.read("01-clean-split.xlsx");
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        try (POIFSFileSystem fs = new POIFSFileSystem()) {
            Encryptor encryptor = new EncryptionInfo(EncryptionMode.agile).getEncryptor();
            encryptor.confirmPassword("synthetic-test-password");
            try (var os = encryptor.getDataStream(fs)) {
                os.write(plain);
            }
            fs.writeFilesystem(out);
        }

        assertThatThrownBy(() -> reader.read(out.toByteArray()))
                .isInstanceOfSatisfying(RosterImportException.class, e -> {
                    assertThat(e.code()).isEqualTo(RosterImportException.FILE_UNREADABLE);
                    assertThat(e.getBody().getDetail()).contains("паролем");
                });
    }

    @Test
    void refusesTooLargeInput() {
        assertCode(() -> reader.read(new byte[RosterWorkbookReader.MAX_BYTES + 1]),
                RosterImportException.FILE_TOO_LARGE, HttpStatus.CONTENT_TOO_LARGE);
        assertCode(() -> reader.readText("а".repeat(RosterWorkbookReader.MAX_TEXT + 1)),
                RosterImportException.FILE_TOO_LARGE, HttpStatus.CONTENT_TOO_LARGE);
    }

    @Test
    void refusesWorkbooksWithFarMoreDataThanAGroupList() {
        byte[] huge = RosterFixtures.xlsx(workbook -> {
            for (int s = 0; s < 3; s++) {
                Sheet sheet = workbook.createSheet("Аркуш" + s);
                for (int r = 0; r < RosterWorkbookReader.MAX_ROWS; r++) {
                    for (int c = 0; c < 12; c++) {
                        RosterFixtures.put(sheet.getRow(r) == null ? sheet.createRow(r) : sheet.getRow(r), c, "x" + c);
                    }
                }
            }
        });

        assertCode(() -> reader.read(huge), RosterImportException.FORMAT_UNSUPPORTED,
                HttpStatus.UNPROCESSABLE_CONTENT);
    }

    @Test
    void cutsLongCellsAndCollapsesWhitespace() {
        String cell = RosterWorkbookReader.clean("  Липодюк  Олег \n Петрович ");
        assertThat(cell).isEqualTo("Липодюк Олег Петрович");
        assertThat(RosterWorkbookReader.clean("я".repeat(RosterWorkbookReader.MAX_CELL + 50)))
                .hasSize(RosterWorkbookReader.MAX_CELL);
    }

    private static void assertCode(org.assertj.core.api.ThrowableAssert.ThrowingCallable call, String code,
                                   HttpStatus status) {
        assertThatThrownBy(call).isInstanceOfSatisfying(RosterImportException.class, e -> {
            assertThat(e.code()).isEqualTo(code);
            assertThat(e.getStatusCode().value()).isEqualTo(status.value());
        });
    }

    private static byte[] zip(String[]... entries) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        try (ZipOutputStream zip = new ZipOutputStream(out)) {
            for (String[] entry : entries) {
                zip.putNextEntry(new ZipEntry(entry[0]));
                zip.write(entry[1].getBytes(StandardCharsets.UTF_8));
                zip.closeEntry();
            }
        }
        return out.toByteArray();
    }
}
