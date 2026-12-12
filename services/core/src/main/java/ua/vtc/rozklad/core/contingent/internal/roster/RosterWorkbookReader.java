package ua.vtc.rozklad.core.contingent.internal.roster;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.Charset;
import java.nio.charset.CodingErrorAction;
import java.nio.charset.StandardCharsets;
import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.regex.Pattern;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;
import org.apache.poi.EncryptedDocumentException;
import org.apache.poi.UnsupportedFileFormatException;
import org.apache.poi.ooxml.POIXMLException;
import org.apache.poi.openxml4j.exceptions.OpenXML4JRuntimeException;
import org.apache.poi.openxml4j.util.ZipSecureFile;
import org.apache.poi.ss.usermodel.Cell;
import org.apache.poi.ss.usermodel.CellType;
import org.apache.poi.ss.usermodel.DataFormatter;
import org.apache.poi.ss.usermodel.DateUtil;
import org.apache.poi.ss.usermodel.Row;
import org.apache.poi.ss.usermodel.Sheet;
import org.apache.poi.ss.usermodel.Workbook;
import org.apache.poi.ss.usermodel.WorkbookFactory;
import org.apache.poi.util.IOUtils;
import org.apache.poi.util.RecordFormatException;
import org.springframework.stereotype.Component;

/**
 * Reads an uploaded group list ({@code .xlsx}, {@code .xls}, {@code .csv}; ODS is refused with a hint, DEC-38) into
 * a {@link RosterWorkbook}. The format comes from the bytes, never from the file name.
 * <p>
 * Limits (ROADMAP §4.3 rule 9): the file at most {@value #MAX_BYTES} bytes; an XLSX is first unpacked by
 * {@link #checkZip} counting the real inflated bytes (one part ≤ {@value #MAX_ENTRY_BYTES}, all parts ≤
 * {@value #MAX_TOTAL_BYTES}, at most {@value #MAX_ZIP_ENTRIES} parts), so a zip bomb is refused before POI builds
 * anything; POI's own process-wide limits ({@code ZipSecureFile}, {@code IOUtils}) are set as well. At most
 * {@value #MAX_SHEETS} sheets, {@value #MAX_ROWS} rows and {@value #MAX_COLUMNS} columns per sheet are read; a cell
 * keeps at most {@value #MAX_CELL} characters, all sheets together at most {@value #MAX_CELLS} filled cells. Formulas are not evaluated: the cached result is read.
 */
@Component
public class RosterWorkbookReader {

    /** As the web checks before sending and as {@code spring.servlet.multipart.max-file-size}. */
    static final int MAX_BYTES = 20 * 1024 * 1024;
    /** Pasted rows (characters). */
    static final int MAX_TEXT = 1_000_000;
    static final long MAX_ENTRY_BYTES = 8L * 1024 * 1024;
    static final long MAX_TOTAL_BYTES = 32L * 1024 * 1024;
    static final int MAX_ZIP_ENTRIES = 500;
    static final int MAX_SHEETS = 20;
    static final int MAX_ROWS = 2000;
    static final int MAX_COLUMNS = 40;
    static final int MAX_CELL = 500;
    /** Filled cells in all sheets: a group list is a few hundred, the parsed file is kept in memory. */
    static final int MAX_CELLS = 60_000;
    /** Characters in all cells together: bounds the memory of one kept import (about 4 MB). */
    static final long MAX_CHARS = 2_000_000;

    /** POI-wide limits (the same for every reader in core): one package part, one record allocation. */
    static final long POI_MAX_ENTRY_BYTES = 16L * 1024 * 1024;
    static final int POI_MAX_RECORD_BYTES = 25 * 1024 * 1024;
    static final double POI_MIN_INFLATE_RATIO = 0.01;

    private static final byte[] ZIP = {0x50, 0x4B, 0x03, 0x04};
    private static final byte[] OLE2 = {(byte) 0xD0, (byte) 0xCF, 0x11, (byte) 0xE0, (byte) 0xA1, (byte) 0xB1, 0x1A,
            (byte) 0xE1};
    private static final Charset WINDOWS_1251 = Charset.forName("windows-1251");
    private static final DateTimeFormatter DATE = DateTimeFormatter.ofPattern("dd.MM.yyyy");
    private static final Pattern WHITESPACE = Pattern.compile("[\\s\\u00A0\\u2007\\u202F]+");

    static final String ODS_HINT = "Файли ODS не підтримуються. Збережіть список як Excel (.xlsx): "
            + "у LibreOffice «Файл → Зберегти як…» і тип «Excel 2007–365».";
    static final String UNSUPPORTED = "Підтримуються лише файли Excel (.xlsx, .xls) і CSV.";
    static final String DAMAGED = "Файл пошкоджений або це не таблиця. Відкрийте його в Excel і збережіть ще раз.";
    static final String TOO_MANY_CELLS = "У файлі забагато даних для списку групи. "
            + "Залиште в ньому лише аркуш зі списком.";
    static final String PROTECTED = "Файл захищено паролем. Збережіть його без пароля й спробуйте ще раз.";
    static final String BOMB = "Файл після розпакування завеликий або має підозрілу будову. Збережіть список "
            + "у новий файл Excel без зайвих аркушів і зображень.";

    static {
        applyPoiLimits();
    }

    /** Idempotent: POI's process-wide limits for reading uploaded office files in core. */
    static void applyPoiLimits() {
        ZipSecureFile.setMinInflateRatio(POI_MIN_INFLATE_RATIO);
        ZipSecureFile.setMaxEntrySize(POI_MAX_ENTRY_BYTES);
        IOUtils.setByteArrayMaxOverride(POI_MAX_RECORD_BYTES);
    }

    /**
     * @throws RosterImportException 413 over {@value #MAX_BYTES} bytes; 422 empty, unsupported, damaged,
     *                               password-protected, a zip bomb or without any filled cell
     */
    public RosterWorkbook read(byte[] content) {
        if (content == null || content.length == 0) {
            throw RosterImportException.empty();
        }
        if (content.length > MAX_BYTES) {
            throw RosterImportException.tooLarge(MAX_BYTES);
        }
        RosterWorkbook workbook;
        if (startsWith(content, ZIP)) {
            checkZip(content);
            workbook = poi(content, RosterWorkbook.Format.XLSX);
        } else if (startsWith(content, OLE2)) {
            workbook = poi(content, RosterWorkbook.Format.XLS);
        } else {
            workbook = csv(content);
        }
        return checked(workbook);
    }

    /**
     * Rows pasted from Sheets or Excel: tab-separated (another delimiter is guessed when there is no tab), quoted
     * cells as Excel copies them.
     *
     * @throws RosterImportException 422 empty or without any filled cell, 413 over {@value #MAX_TEXT} characters
     */
    public RosterWorkbook readText(String text) {
        if (text == null || text.isBlank()) {
            throw RosterImportException.empty();
        }
        if (text.length() > MAX_TEXT) {
            throw RosterImportException.tooLarge(MAX_BYTES);
        }
        char delimiter = text.indexOf('\t') >= 0 ? '\t' : CsvTable.delimiter(text);
        return checked(new RosterWorkbook(RosterWorkbook.Format.TEXT, List.of(table("Вставлені рядки", text,
                delimiter))));
    }

    private static RosterWorkbook checked(RosterWorkbook workbook) {
        if (workbook.sheets().stream().noneMatch(RosterWorkbook.Sheet::hasData)) {
            throw RosterImportException.noData();
        }
        long cells = 0;
        long chars = 0;
        for (RosterWorkbook.Sheet sheet : workbook.sheets()) {
            for (List<String> row : sheet.rows()) {
                for (String cell : row) {
                    if (!cell.isEmpty()) {
                        cells++;
                        chars += cell.length();
                    }
                }
            }
        }
        if (cells > MAX_CELLS || chars > MAX_CHARS) {
            throw RosterImportException.unsupported(TOO_MANY_CELLS);
        }
        return workbook;
    }

    /** Unpacks every entry counting real bytes; refuses ODS, non-spreadsheet packages and zip bombs. */
    static void checkZip(byte[] content) {
        long total = 0;
        int entries = 0;
        boolean spreadsheet = false;
        byte[] buffer = new byte[16 * 1024];
        try (ZipInputStream zip = new ZipInputStream(new ByteArrayInputStream(content))) {
            ZipEntry entry;
            while ((entry = zip.getNextEntry()) != null) {
                if (++entries > MAX_ZIP_ENTRIES) {
                    throw RosterImportException.unreadable(BOMB, null);
                }
                String name = entry.getName();
                if ("mimetype".equals(name)) {
                    String mime = new String(zip.readNBytes(128), StandardCharsets.US_ASCII);
                    if (mime.startsWith("application/vnd.oasis.opendocument")) {
                        throw RosterImportException.unsupported(ODS_HINT);
                    }
                    continue;
                }
                spreadsheet |= "xl/workbook.xml".equals(name) || name.startsWith("xl/worksheets/");
                long size = 0;
                int read;
                while ((read = zip.read(buffer)) > 0) {
                    size += read;
                    total += read;
                    if (size > MAX_ENTRY_BYTES || total > MAX_TOTAL_BYTES) {
                        throw RosterImportException.unreadable(BOMB, null);
                    }
                }
            }
        } catch (IOException | IllegalArgumentException e) {
            throw RosterImportException.unreadable(DAMAGED, e);
        }
        if (entries == 0) {
            throw RosterImportException.unreadable(DAMAGED, null);
        }
        if (!spreadsheet) {
            throw RosterImportException.unsupported(UNSUPPORTED);
        }
    }

    private static RosterWorkbook poi(byte[] content, RosterWorkbook.Format format) {
        applyPoiLimits();
        try (Workbook workbook = WorkbookFactory.create(new ByteArrayInputStream(content))) {
            DataFormatter formatter = new DataFormatter(Locale.forLanguageTag("uk"));
            formatter.setUseCachedValuesForFormulaCells(true);
            List<RosterWorkbook.Sheet> sheets = new ArrayList<>();
            int count = Math.min(workbook.getNumberOfSheets(), MAX_SHEETS);
            for (int i = 0; i < count; i++) {
                if (workbook.isSheetVeryHidden(i)) {
                    continue;
                }
                Sheet sheet = workbook.getSheetAt(i);
                sheets.add(new RosterWorkbook.Sheet(clean(sheet.getSheetName()), rows(sheet, formatter)));
            }
            return new RosterWorkbook(format, sheets);
        } catch (EncryptedDocumentException e) {
            throw RosterImportException.unreadable(PROTECTED, e);
        } catch (UnsupportedFileFormatException e) {
            throw RosterImportException.unsupported(UNSUPPORTED);
        } catch (IOException | POIXMLException | OpenXML4JRuntimeException | RecordFormatException
                 | IllegalArgumentException | IllegalStateException | ArrayIndexOutOfBoundsException e) {
            // POI повідомляє про пошкоджений файл різними винятками; вміст файлу в журнал не потрапляє
            String message = e.getMessage() == null ? "" : e.getMessage().toLowerCase(Locale.ROOT);
            throw RosterImportException.unreadable(message.contains("zip bomb") ? BOMB : DAMAGED, e);
        }
    }

    private static List<List<String>> rows(Sheet sheet, DataFormatter formatter) {
        int last = Math.min(sheet.getLastRowNum(), MAX_ROWS - 1);
        List<List<String>> rows = new ArrayList<>(Math.max(0, last + 1));
        for (int r = 0; r <= last; r++) {
            Row row = sheet.getRow(r);
            List<String> cells = new ArrayList<>();
            if (row != null && row.getLastCellNum() > 0) {
                int lastCell = Math.min(row.getLastCellNum(), MAX_COLUMNS);
                for (int c = 0; c < lastCell; c++) {
                    cells.add(text(row.getCell(c), formatter));
                }
            }
            rows.add(trimEnd(cells));
        }
        return trimTrailingRows(rows);
    }

    private static String text(Cell cell, DataFormatter formatter) {
        if (cell == null) {
            return "";
        }
        CellType type = cell.getCellType() == CellType.FORMULA ? cell.getCachedFormulaResultType() : cell.getCellType();
        if (type == CellType.NUMERIC) {
            if (DateUtil.isCellDateFormatted(cell)) {
                LocalDateTime date = cell.getLocalDateTimeCellValue();
                return date == null ? "" : DATE.format(date);
            }
            double value = cell.getNumericCellValue();
            if (value == Math.rint(value) && Math.abs(value) < 1e15) {
                return Long.toString((long) value);
            }
        }
        if (type == CellType.ERROR) {
            return "";
        }
        return clean(formatter.formatCellValue(cell));
    }

    // --- CSV ------------------------------------------------------------------------------------------------

    private static RosterWorkbook csv(byte[] content) {
        String text = decode(content);
        int probe = Math.min(text.length(), 4096);
        for (int i = 0; i < probe; i++) {
            char c = text.charAt(i);
            if (c == 0 || (Character.isISOControl(c) && c != '\n' && c != '\r' && c != '\t')) {
                throw RosterImportException.unsupported(UNSUPPORTED);
            }
        }
        return new RosterWorkbook(RosterWorkbook.Format.CSV, List.of(table("CSV", text, CsvTable.delimiter(text))));
    }

    private static RosterWorkbook.Sheet table(String name, String text, char delimiter) {
        List<List<String>> rows = CsvTable.parse(text, delimiter, MAX_ROWS, MAX_COLUMNS).stream()
                .map(cells -> trimEnd(cells.stream().map(RosterWorkbookReader::clean).toList()))
                .toList();
        return new RosterWorkbook.Sheet(name, trimTrailingRows(new ArrayList<>(rows)));
    }

    /** UTF-8 (with or without BOM), UTF-16 with a BOM, otherwise Windows-1251 (Excel's «CSV» on Ukrainian Windows). */
    static String decode(byte[] content) {
        if (content.length >= 3 && (content[0] & 0xFF) == 0xEF && (content[1] & 0xFF) == 0xBB
                && (content[2] & 0xFF) == 0xBF) {
            return new String(content, 3, content.length - 3, StandardCharsets.UTF_8);
        }
        if (content.length >= 2 && (content[0] & 0xFF) == 0xFF && (content[1] & 0xFF) == 0xFE) {
            return new String(content, 2, content.length - 2, StandardCharsets.UTF_16LE);
        }
        if (content.length >= 2 && (content[0] & 0xFF) == 0xFE && (content[1] & 0xFF) == 0xFF) {
            return new String(content, 2, content.length - 2, StandardCharsets.UTF_16BE);
        }
        try {
            return StandardCharsets.UTF_8.newDecoder()
                    .onMalformedInput(CodingErrorAction.REPORT)
                    .onUnmappableCharacter(CodingErrorAction.REPORT)
                    .decode(ByteBuffer.wrap(content)).toString();
        } catch (CharacterCodingException notUtf8) {
            return new String(content, WINDOWS_1251);
        }
    }

    // --- helpers --------------------------------------------------------------------------------------------

    static String clean(String raw) {
        if (raw == null) {
            return "";
        }
        String value = WHITESPACE.matcher(raw).replaceAll(" ").strip();
        return value.length() > MAX_CELL ? value.substring(0, MAX_CELL) : value;
    }

    private static List<String> trimEnd(List<String> cells) {
        int end = cells.size();
        while (end > 0 && cells.get(end - 1).isEmpty()) {
            end--;
        }
        return end == cells.size() ? cells : cells.subList(0, end);
    }

    private static List<List<String>> trimTrailingRows(List<List<String>> rows) {
        int end = rows.size();
        while (end > 0 && rows.get(end - 1).isEmpty()) {
            end--;
        }
        return rows.subList(0, end);
    }

    private static boolean startsWith(byte[] content, byte[] magic) {
        if (content.length < magic.length) {
            return false;
        }
        for (int i = 0; i < magic.length; i++) {
            if (content[i] != magic[i]) {
                return false;
            }
        }
        return true;
    }
}
