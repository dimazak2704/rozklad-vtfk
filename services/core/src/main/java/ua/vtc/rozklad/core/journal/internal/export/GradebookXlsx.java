package ua.vtc.rozklad.core.journal.internal.export;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import org.apache.poi.ss.usermodel.BorderStyle;
import org.apache.poi.ss.usermodel.Cell;
import org.apache.poi.ss.usermodel.CellStyle;
import org.apache.poi.ss.usermodel.ClientAnchor;
import org.apache.poi.ss.usermodel.Comment;
import org.apache.poi.ss.usermodel.CreationHelper;
import org.apache.poi.ss.usermodel.Drawing;
import org.apache.poi.ss.usermodel.FillPatternType;
import org.apache.poi.ss.usermodel.HorizontalAlignment;
import org.apache.poi.ss.usermodel.Row;
import org.apache.poi.ss.usermodel.Sheet;
import org.apache.poi.ss.usermodel.VerticalAlignment;
import org.apache.poi.ss.util.CellRangeAddress;
import org.apache.poi.ss.util.WorkbookUtil;
import org.apache.poi.xssf.streaming.SXSSFWorkbook;
import org.apache.poi.xssf.usermodel.XSSFCellStyle;
import org.apache.poi.xssf.usermodel.XSSFColor;
import org.apache.poi.xssf.usermodel.XSSFFont;
import ua.vtc.rozklad.core.journal.internal.export.GradebookSheet.Kind;
import ua.vtc.rozklad.core.journal.internal.export.GradebookSheet.LegendLine;
import ua.vtc.rozklad.core.journal.internal.export.GradebookSheet.SheetCell;
import ua.vtc.rozklad.core.journal.internal.export.GradebookSheet.SheetColumn;
import ua.vtc.rozklad.core.journal.internal.export.GradebookSheet.SheetRow;

/**
 * Gradebooks as one XLSX workbook (J-07), streamed with SXSSF: a sheet per gradebook (named after the discipline,
 * unique, at most 31 characters) and the sheet «Умовні позначення». It is also the read-only «вивантажити у
 * Sheets» path, so a sheet is laid out for Google Sheets and Excel alike:
 * <ul>
 *   <li>row 1 the title; row 2 «№», «Студент» and the real dates of the columns (date cells, {@code dd.mm});
 *       row 3 the pair («п.1 пг.2»), the own column's title or the КП's dates; the topic of a pair is the note of
 *       its header. Rows 1–3 and the two name columns are frozen, row 3 carries the filter;</li>
 *   <li>grades and КП values are numbers (КП with the period's decimals, the average with two), marks text;</li>
 *   <li>fills and notes as {@link GradebookSheet} decides; inactive students grey italic.</li>
 * </ul>
 * Text is cleaned of characters XML cannot hold; nothing is written as a formula.
 */
public final class GradebookXlsx {

    public static final String MEDIA_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
    static final String LEGEND_SHEET = "Умовні позначення";
    static final int HEADER_ROWS = 3;
    static final int NAME_COLUMNS = 2;
    static final String FONT = "Times New Roman";
    static final String AUTHOR = "Розклад ВТФК";
    private static final int WINDOW = 100;
    private static final short FONT_SIZE = 11;
    private static final String HEADER_FILL = "F2F2F2";
    private static final String MUTED_COLOR = "7F7F7F";

    private GradebookXlsx() {
    }

    /**
     * The workbook of the sheets, in order; {@code generatedAt} goes on the legend sheet.
     *
     * @throws IllegalArgumentException without sheets
     */
    public static byte[] render(List<GradebookSheet> sheets, String generatedAt) {
        if (sheets.isEmpty()) {
            throw new IllegalArgumentException("A workbook needs at least one gradebook");
        }
        SXSSFWorkbook workbook = new SXSSFWorkbook(WINDOW);
        try {
            workbook.getXSSFWorkbook().getProperties().getCoreProperties().setCreator(AUTHOR);
            workbook.getXSSFWorkbook().getProperties().getCoreProperties()
                    .setTitle(clean(sheets.size() == 1 ? sheets.getFirst().title() : "Журнали групи"));
            Styles styles = new Styles(workbook);
            Set<String> taken = new HashSet<>();
            for (GradebookSheet sheet : sheets) {
                new SheetWriter(workbook, workbook.createSheet(unique(sheet.name(), taken)), styles, sheet).write();
            }
            legend(workbook.createSheet(unique(LEGEND_SHEET, taken)), styles, sheets, generatedAt);
            ByteArrayOutputStream out = new ByteArrayOutputStream(64 * 1024);
            workbook.write(out);
            return out.toByteArray();
        } catch (IOException e) {
            throw new UncheckedIOException("Could not write the gradebook workbook", e);
        } finally {
            workbook.dispose();
            try {
                workbook.close();
            } catch (IOException ignored) {
                // тимчасові файли SXSSF уже видалено dispose()
            }
        }
    }

    /** An Excel sheet name: safe characters, at most 31, unique ignoring case (« (2)» … cut to fit). */
    static String unique(String wanted, Set<String> taken) {
        String wantedName = strip(clean(wanted == null ? "" : wanted).replace('\n', ' '));
        // POI називає порожню назву «empty»: порожнє ім'я одразу стає «Аркуш»
        String base = wantedName.isEmpty() ? "" : WorkbookUtil.createSafeSheetName(wantedName, ' ').strip();
        base = strip(base.length() > 31 ? base.substring(0, 31) : base);
        if (base.isEmpty()) {
            base = "Аркуш";
        }
        String name = base;
        for (int n = 2; !taken.add(name.toLowerCase(Locale.ROOT)); n++) {
            String suffix = " (" + n + ")";
            name = strip(base.substring(0, Math.min(base.length(), 31 - suffix.length()))) + suffix;
        }
        return name;
    }

    private static String strip(String name) {
        String result = name.strip();
        while (result.startsWith("'")) {
            result = result.substring(1).strip();
        }
        while (result.endsWith("'")) {
            result = result.substring(0, result.length() - 1).strip();
        }
        return result;
    }

    /** Drops characters XML 1.0 cannot hold (control characters other than tab and line feed). */
    static String clean(String text) {
        if (text == null) {
            return null;
        }
        StringBuilder out = new StringBuilder(text.length());
        String normalised = text.replace("\r\n", "\n").replace('\r', '\n');
        for (int i = 0; i < normalised.length(); i++) {
            char c = normalised.charAt(i);
            if (c == '\n' || c == '\t' || c >= 0x20 && c != 0xFFFE && c != 0xFFFF) {
                out.append(c);
            }
        }
        // Excel тримає в клітинці не більше 32 767 символів
        return out.length() > 32_000 ? out.substring(0, 32_000) : out.toString();
    }

    /** The legend of every sheet once each (same symbol, meaning and fill), then when the file was made. */
    private static void legend(Sheet sheet, Styles styles, List<GradebookSheet> sheets, String generatedAt) {
        sheet.setColumnWidth(0, 14 * 256);
        sheet.setColumnWidth(1, 80 * 256);
        Row title = sheet.createRow(0);
        text(title, 0, LEGEND_SHEET, styles.get(new Key(true, false, null, null, false, false, 13)));
        Row header = sheet.createRow(1);
        CellStyle head = styles.get(new Key(true, false, HEADER_FILL, null, true, true, FONT_SIZE));
        text(header, 0, "Позначення", head);
        text(header, 1, "Значення", head);
        Set<LegendLine> lines = new LinkedHashSet<>();
        sheets.forEach(found -> lines.addAll(found.legend()));
        int index = 2;
        CellStyle meaning = styles.get(new Key(false, false, null, null, true, false, FONT_SIZE));
        for (LegendLine line : lines) {
            Row row = sheet.createRow(index++);
            text(row, 0, line.symbol(), styles.get(new Key(true, false, line.fill(), null, true, true, FONT_SIZE)));
            text(row, 1, line.meaning(), meaning);
        }
        Row made = sheet.createRow(index + 1);
        text(made, 0, "Сформовано: " + generatedAt, styles.get(new Key(false, true, null, null, false, false,
                FONT_SIZE)));
        sheet.createFreezePane(0, 2);
    }

    private static void text(Row row, int column, String value, CellStyle style) {
        Cell cell = row.createCell(column);
        cell.setCellStyle(style);
        String cleaned = clean(value);
        if (cleaned == null || cleaned.isEmpty()) {
            cell.setBlank();
        } else {
            cell.setCellValue(cleaned);
        }
    }

    /** One gradebook sheet, rows strictly top to bottom (SXSSF keeps only a window of them). */
    private static final class SheetWriter {

        private final SXSSFWorkbook workbook;
        private final Sheet sheet;
        private final Styles styles;
        private final GradebookSheet data;
        private Drawing<?> drawing;

        SheetWriter(SXSSFWorkbook workbook, Sheet sheet, Styles styles, GradebookSheet data) {
            this.workbook = workbook;
            this.sheet = sheet;
            this.styles = styles;
            this.data = data;
        }

        void write() {
            List<SheetColumn> columns = data.columns();
            int last = NAME_COLUMNS + columns.size() - 1;
            sheet.setColumnWidth(0, 5 * 256);
            sheet.setColumnWidth(1, 34 * 256);
            for (int c = 0; c < columns.size(); c++) {
                sheet.setColumnWidth(NAME_COLUMNS + c, (columns.get(c).kind().summary() ? 14 : 8) * 256);
            }
            Row title = sheet.createRow(0);
            String facts = String.join(" · ", data.facts().stream()
                    .filter(fact -> !"Група".equals(fact.label()) && !"Дисципліна".equals(fact.label()))
                    .map(fact -> fact.label().toLowerCase(Locale.ROOT) + " " + fact.value()).toList());
            text(title, 0, data.title() + (facts.isEmpty() ? "" : " · " + facts),
                    styles.get(new Key(true, false, null, null, false, false, 12)));

            Row dates = sheet.createRow(1);
            Row labels = sheet.createRow(2);
            CellStyle head = styles.get(new Key(true, false, HEADER_FILL, null, true, true, FONT_SIZE));
            text(dates, 0, "№", head);
            text(labels, 0, "", head);
            text(dates, 1, "Студент", head);
            text(labels, 1, "", head);
            sheet.addMergedRegion(new CellRangeAddress(1, 2, 0, 0));
            sheet.addMergedRegion(new CellRangeAddress(1, 2, 1, 1));
            for (int c = 0; c < columns.size(); c++) {
                SheetColumn column = columns.get(c);
                int index = NAME_COLUMNS + c;
                String fill = column.fill() != null ? column.fill() : HEADER_FILL;
                CellStyle style = styles.get(new Key(true, false, fill, null, true, true, FONT_SIZE));
                if (column.date() != null) {
                    Cell date = dates.createCell(index);
                    date.setCellStyle(styles.get(new Key(true, false, fill, "dd.mm", true, true, FONT_SIZE)));
                    date.setCellValue(column.date());
                    text(labels, index, column.label(), style);
                } else if (column.kind() == Kind.CONTROL_PERIOD) {
                    text(dates, index, column.label(), style);
                    text(labels, index, column.period(), style);
                } else {
                    text(dates, index, column.label(), style);
                    text(labels, index, "", style);
                    sheet.addMergedRegion(new CellRangeAddress(1, 2, index, index));
                }
                // без дати й не КП заголовок займає обидва рядки: примітка — на верхній клітинці
                note(column.date() == null && column.kind() != Kind.CONTROL_PERIOD ? dates.getCell(index)
                        : labels.getCell(index), column.note());
            }

            int index = HEADER_ROWS;
            for (SheetRow student : data.rows()) {
                Row row = sheet.createRow(index++);
                Cell number = row.createCell(0);
                number.setCellStyle(styles.get(new Key(false, student.inactive(), null, null, true, true,
                        FONT_SIZE)));
                number.setCellValue(student.number());
                Cell name = row.createCell(1);
                name.setCellStyle(styles.get(new Key(false, student.inactive(), null, null, true, false, FONT_SIZE)));
                name.setCellValue(clean(student.name()));
                for (int c = 0; c < student.cells().size(); c++) {
                    value(row.createCell(NAME_COLUMNS + c), student.cells().get(c), student.inactive());
                }
            }
            sheet.createFreezePane(NAME_COLUMNS, HEADER_ROWS);
            sheet.setAutoFilter(new CellRangeAddress(HEADER_ROWS - 1, Math.max(HEADER_ROWS - 1, index - 1), 0,
                    last));
            sheet.getPrintSetup().setLandscape(true);
            sheet.getPrintSetup().setPaperSize(org.apache.poi.ss.usermodel.PrintSetup.A4_PAPERSIZE);
            sheet.setRepeatingRows(new CellRangeAddress(1, HEADER_ROWS - 1, -1, -1));
            sheet.setRepeatingColumns(new CellRangeAddress(-1, -1, 0, NAME_COLUMNS - 1));
        }

        private void value(Cell cell, SheetCell data, boolean muted) {
            String format = switch (data.value()) {
                case BigDecimal ignored when data.decimals() != null ->
                        data.decimals() == 0 ? "0" : "0." + "0".repeat(data.decimals());
                case null, default -> null;
            };
            cell.setCellStyle(styles.get(new Key(false, muted, data.fill(), format, true, true, FONT_SIZE)));
            switch (data.value()) {
                case null -> cell.setBlank();
                case Integer number -> cell.setCellValue(number);
                case BigDecimal number -> cell.setCellValue(number.doubleValue());
                case LocalDate date -> cell.setCellValue(date);
                default -> cell.setCellValue(clean(data.value().toString()));
            }
            note(cell, data.note());
        }

        private void note(Cell cell, String text) {
            if (cell == null || text == null || text.isBlank()) {
                return;
            }
            if (drawing == null) {
                drawing = sheet.createDrawingPatriarch();
            }
            CreationHelper helper = workbook.getCreationHelper();
            ClientAnchor anchor = helper.createClientAnchor();
            anchor.setCol1(cell.getColumnIndex() + 1);
            anchor.setCol2(cell.getColumnIndex() + 5);
            anchor.setRow1(cell.getRowIndex());
            anchor.setRow2(cell.getRowIndex() + 4);
            Comment comment = drawing.createCellComment(anchor);
            comment.setString(helper.createRichTextString(clean(text)));
            comment.setAuthor(AUTHOR);
            // SXSSF пам'ятає примітку лише на клітинці; Excel читає адресу самої примітки
            comment.setAddress(cell.getRowIndex(), cell.getColumnIndex());
            cell.setCellComment(comment);
        }
    }

    /** What makes a cell style; equal keys share one style of the workbook. */
    private record Key(boolean bold, boolean muted, String fill, String format, boolean border, boolean centre,
                       int size) {
    }

    private static final class Styles {

        private final SXSSFWorkbook workbook;
        private final Map<Key, CellStyle> styles = new HashMap<>();
        private final Map<String, XSSFFont> fonts = new HashMap<>();

        Styles(SXSSFWorkbook workbook) {
            this.workbook = workbook;
        }

        CellStyle get(Key key) {
            return styles.computeIfAbsent(key, this::create);
        }

        private CellStyle create(Key key) {
            XSSFCellStyle style = (XSSFCellStyle) workbook.createCellStyle();
            style.setFont(font(key));
            style.setAlignment(key.centre() ? HorizontalAlignment.CENTER : HorizontalAlignment.LEFT);
            style.setVerticalAlignment(VerticalAlignment.CENTER);
            if (key.fill() != null) {
                style.setFillForegroundColor(new XSSFColor(rgb(key.fill())));
                style.setFillPattern(FillPatternType.SOLID_FOREGROUND);
            }
            if (key.format() != null) {
                style.setDataFormat(workbook.createDataFormat().getFormat(key.format()));
            }
            if (key.border()) {
                style.setBorderTop(BorderStyle.THIN);
                style.setBorderBottom(BorderStyle.THIN);
                style.setBorderLeft(BorderStyle.THIN);
                style.setBorderRight(BorderStyle.THIN);
            }
            return style;
        }

        private XSSFFont font(Key key) {
            return fonts.computeIfAbsent(key.bold() + "|" + key.muted() + "|" + key.size(), ignored -> {
                XSSFFont font = (XSSFFont) workbook.createFont();
                font.setFontName(FONT);
                font.setFontHeightInPoints((short) key.size());
                font.setBold(key.bold());
                font.setItalic(key.muted());
                if (key.muted()) {
                    font.setColor(new XSSFColor(rgb(MUTED_COLOR)));
                }
                return font;
            });
        }

        private static byte[] rgb(String hex) {
            Objects.requireNonNull(hex, "hex");
            return new byte[] {(byte) Integer.parseInt(hex.substring(0, 2), 16),
                    (byte) Integer.parseInt(hex.substring(2, 4), 16),
                    (byte) Integer.parseInt(hex.substring(4, 6), 16)};
        }
    }
}
