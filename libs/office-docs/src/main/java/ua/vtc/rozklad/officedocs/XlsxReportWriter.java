package ua.vtc.rozklad.officedocs;

import java.io.IOException;
import java.io.OutputStream;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.apache.poi.ss.usermodel.BorderStyle;
import org.apache.poi.ss.usermodel.ClientAnchor;
import org.apache.poi.ss.usermodel.Comment;
import org.apache.poi.ss.usermodel.CreationHelper;
import org.apache.poi.ss.usermodel.Drawing;
import org.apache.poi.ss.usermodel.FillPatternType;
import org.apache.poi.ss.usermodel.HorizontalAlignment;
import org.apache.poi.ss.usermodel.PrintSetup;
import org.apache.poi.ss.usermodel.Sheet;
import org.apache.poi.ss.usermodel.VerticalAlignment;
import org.apache.poi.ss.usermodel.Workbook;
import org.apache.poi.ss.util.CellRangeAddress;
import org.apache.poi.xssf.streaming.SXSSFWorkbook;
import org.apache.poi.xssf.usermodel.XSSFCellStyle;
import org.apache.poi.xssf.usermodel.XSSFColor;
import org.apache.poi.xssf.usermodel.XSSFFont;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;
import org.apache.poi.ooxml.POIXMLProperties;

/**
 * Writes a {@link ReportDocument} as XLSX: one sheet per section (plus a legend sheet), real numbers and dates
 * with formats, fills and bold rules from the row styles, frozen and print-repeated table headers, cell notes,
 * A4 print setup fitted to the page width and Times New Roman throughout. Documents with more than
 * {@value #STREAMING_THRESHOLD} data rows are written with SXSSF (a sliding window of rows, temporary files
 * deleted afterwards), smaller ones with XSSF.
 */
public final class XlsxReportWriter implements ReportWriter {

    public static final String MEDIA_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
    /** Above this many data rows the workbook is streamed. */
    public static final int STREAMING_THRESHOLD = 1_000;

    static final String LEGEND_SHEET = "Умовні позначення";
    static final String DATE_FORMAT = "dd.mm.yyyy";
    static final String DATE_TIME_FORMAT = "dd.mm.yyyy hh:mm";
    static final String COMMENT_AUTHOR = "Розклад ВТФК";
    private static final int STREAMING_WINDOW = 200;
    private static final int TABLE_FONT_DEFAULT = 11;
    /** Width of one character of the default font in millimetres (Excel column widths count characters). */
    private static final double CHAR_WIDTH_MM = 1.852;
    private static final int MAX_COLUMN_WIDTH = 255 * 256;
    private static final double MM_PER_POINT_OF_CHAR = 0.19;
    private static final double INCH_MM = 25.4;

    @Override
    public String mediaType() {
        return MEDIA_TYPE;
    }

    @Override
    public String extension() {
        return "xlsx";
    }

    /** Whether the document is written with SXSSF. */
    static boolean streams(ReportDocument document) {
        return document.rowCount() > STREAMING_THRESHOLD;
    }

    @Override
    public void write(ReportDocument document, OutputStream out) throws IOException {
        boolean streaming = streams(document);
        XSSFWorkbook base = new XSSFWorkbook();
        Workbook workbook = streaming ? new SXSSFWorkbook(base, STREAMING_WINDOW) : base;
        try {
            XSSFFont defaultFont = base.getFontAt(0);
            defaultFont.setFontName(Fonts.FAMILY);
            defaultFont.setFontHeightInPoints((short) TABLE_FONT_DEFAULT);
            POIXMLProperties.CoreProperties properties = base.getProperties().getCoreProperties();
            properties.setTitle(document.title());
            properties.setCreator(COMMENT_AUTHOR);

            Styles styles = new Styles(workbook);
            SheetNames names = new SheetNames();
            for (Section section : document.sections()) {
                Sheet sheet = workbook.createSheet(names.unique(section.name()));
                new SheetWriter(workbook, sheet, styles, document.page(), section).write(document.watermark());
            }
            if (!document.legend().isEmpty()) {
                Section legend = new Section(LEGEND_SHEET, List.of(Title.of(LEGEND_SHEET),
                        Legends.table(document.legend())));
                Sheet sheet = workbook.createSheet(names.unique(LEGEND_SHEET));
                new SheetWriter(workbook, sheet, styles, PageSetup.a4Portrait(), legend).write(null);
            }
            workbook.write(out);
        } finally {
            if (workbook instanceof SXSSFWorkbook stream) {
                stream.dispose();
            }
            workbook.close();
        }
    }

    /** Excel number format of the value, {@code null} for General. */
    static String numberFormat(Object value, Integer decimals) {
        return switch (value) {
            case BigDecimal ignored when decimals != null -> decimals == 0 ? "0" : "0." + "0".repeat(decimals);
            case LocalDate ignored -> DATE_FORMAT;
            case LocalDateTime ignored -> DATE_TIME_FORMAT;
            case null, default -> null;
        };
    }

    /** Rough count of printed lines of a wrapped text in a cell of the given width. */
    static int estimatedLines(String text, double widthMm, int fontSize) {
        if (text == null || text.isEmpty()) {
            return 1;
        }
        int perLine = Math.max(1, (int) Math.floor(widthMm / (fontSize * MM_PER_POINT_OF_CHAR)));
        int lines = 0;
        for (String part : text.split("\n", -1)) {
            lines += Math.max(1, (part.length() + perLine - 1) / perLine);
        }
        return Math.min(lines, 15);
    }

    /**
     * How many leading columns a key-value label spans so that a label of {@code labelLength} characters fits;
     * at least one, and one column is always left for the value.
     */
    static int labelColumns(double[] columnWidthsMm, int labelLength, int fontSize) {
        double needed = labelLength * fontSize * MM_PER_POINT_OF_CHAR + 4;
        double sum = 0;
        for (int c = 0; c < columnWidthsMm.length - 1; c++) {
            sum += columnWidthsMm[c];
            if (sum >= needed) {
                return c + 1;
            }
        }
        return Math.max(1, columnWidthsMm.length - 1);
    }

    // --- one sheet ------------------------------------------------------------------------------------------

    /** Writes the blocks of one section top to bottom; rows are created strictly in order (SXSSF needs it). */
    private static final class SheetWriter {

        private final Workbook workbook;
        private final Sheet sheet;
        private final Styles styles;
        private final PageSetup page;
        private final Section section;
        private final int width;
        private final double[] columnWidthsMm;
        private int cursor;
        private boolean frozen;
        private Drawing<?> drawing;

        SheetWriter(Workbook workbook, Sheet sheet, Styles styles, PageSetup page, Section section) {
            this.workbook = workbook;
            this.sheet = sheet;
            this.styles = styles;
            this.page = page;
            this.section = section;
            this.columnWidthsMm = columnWidths(section, page);
            this.width = columnWidthsMm.length;
        }

        void write(Watermark watermark) {
            for (int c = 0; c < width; c++) {
                sheet.setColumnWidth(c, (int) Math.min(MAX_COLUMN_WIDTH,
                        Math.round(columnWidthsMm[c] / CHAR_WIDTH_MM * 256) + 200));
            }
            printSetup(watermark);
            if (watermark != null) {
                banner(watermark);
            }
            for (Block block : section.blocks()) {
                switch (block) {
                    case Title title -> title(title);
                    case KeyValueHeader header -> keyValues(header);
                    case Table table -> table(table);
                    case Paragraph paragraph -> paragraph(paragraph);
                    case Signatures signatures -> signatures(signatures);
                    case PageBreak ignored -> {
                        if (cursor > 0) {
                            sheet.setRowBreak(cursor - 1);
                        }
                    }
                }
            }
        }

        /** Widest table column at each index; a sheet without tables gets one column as wide as the page. */
        private static double[] columnWidths(Section section, PageSetup page) {
            List<double[]> tables = new ArrayList<>();
            int count = 0;
            for (Block block : section.blocks()) {
                if (block instanceof Table table) {
                    double[] widths = table.columns().stream().mapToDouble(Column::widthMm).toArray();
                    tables.add(widths);
                    count = Math.max(count, widths.length);
                }
            }
            if (count == 0) {
                return new double[] {page.contentWidthMm()};
            }
            double[] result = new double[count];
            for (double[] widths : tables) {
                for (int c = 0; c < widths.length; c++) {
                    result[c] = Math.max(result[c], widths[c]);
                }
            }
            return result;
        }

        private void printSetup(Watermark watermark) {
            PrintSetup print = sheet.getPrintSetup();
            print.setPaperSize(PrintSetup.A4_PAPERSIZE);
            print.setLandscape(page.landscape());
            print.setFitWidth((short) 1);
            print.setFitHeight((short) 0);
            sheet.setFitToPage(true);
            sheet.setAutobreaks(true);
            sheet.setHorizontallyCenter(true);
            sheet.setMargin(Sheet.TopMargin, page.marginTopMm() / INCH_MM);
            sheet.setMargin(Sheet.RightMargin, page.marginRightMm() / INCH_MM);
            sheet.setMargin(Sheet.BottomMargin, page.marginBottomMm() / INCH_MM);
            sheet.setMargin(Sheet.LeftMargin, page.marginLeftMm() / INCH_MM);
            sheet.getFooter().setCenter("&\"" + Fonts.FAMILY + ",Regular\"&10 Сторінка &P з &N");
            if (watermark != null) {
                sheet.getHeader().setCenter("&\"" + Fonts.FAMILY + ",Bold\"&16 " + watermark.text());
            }
        }

        private void banner(Watermark watermark) {
            merged(watermark.text(), styles.get(new StyleKey(true, false, 16, Fonts.WATERMARK_COLOR, null,
                    Align.CENTER, null, false, false, false)), 1);
        }

        private void title(Title title) {
            merged(title.text(), styles.get(StyleKey.text(true, Fonts.TITLE_SIZE, Align.CENTER, true)), estimatedLines(
                    title.text(), totalWidthMm(), Fonts.TITLE_SIZE));
            for (String subtitle : title.subtitles()) {
                merged(subtitle, styles.get(StyleKey.text(false, Fonts.SUBTITLE_SIZE, Align.CENTER, true)),
                        estimatedLines(subtitle, totalWidthMm(), Fonts.SUBTITLE_SIZE));
            }
            cursor++;
        }

        private void keyValues(KeyValueHeader header) {
            XSSFCellStyle label = styles.get(StyleKey.text(true, Fonts.TEXT_SIZE, Align.LEFT, false));
            XSSFCellStyle value = styles.get(StyleKey.text(false, Fonts.TEXT_SIZE, Align.LEFT, false));
            int longest = header.entries().stream().mapToInt(entry -> entry.label().length()).max().orElse(1);
            int labelEnd = labelColumns(columnWidthsMm, longest, Fonts.TEXT_SIZE) - 1;
            for (KeyValueHeader.Entry entry : header.entries()) {
                org.apache.poi.ss.usermodel.Row row = sheet.createRow(cursor);
                if (width == 1) {
                    text(row, 0, entry.value().isEmpty() ? entry.label() : entry.label() + ": " + entry.value(), label);
                } else {
                    text(row, 0, entry.label(), label);
                    merge(cursor, cursor, 0, labelEnd);
                    text(row, labelEnd + 1, entry.value(), value);
                    merge(cursor, cursor, labelEnd + 1, width - 1);
                }
                cursor++;
            }
            cursor++;
        }

        private void paragraph(Paragraph paragraph) {
            XSSFCellStyle style = styles.get(new StyleKey(paragraph.bold(), paragraph.italic(), paragraph.fontSize(),
                    null, null, paragraph.align(), null, false, false, true));
            merged(paragraph.text(), style, estimatedLines(paragraph.text(), totalWidthMm(), paragraph.fontSize()));
        }

        private void signatures(Signatures signatures) {
            cursor++;
            XSSFCellStyle style = styles.get(StyleKey.text(false, Fonts.TEXT_SIZE, Align.LEFT, false));
            for (Signatures.Signatory signatory : signatures.signatories()) {
                org.apache.poi.ss.usermodel.Row row = sheet.createRow(cursor);
                String line = signatory.name().isEmpty() ? Signatures.LINE : Signatures.LINE + " " + signatory.name();
                if (width == 1) {
                    text(row, 0, signatory.position() + " " + line, style);
                } else if (width == 2) {
                    text(row, 0, signatory.position(), style);
                    text(row, 1, line, style);
                } else {
                    text(row, 0, signatory.position(), style);
                    if (width > 3) {
                        merge(cursor, cursor, 0, width - 3);
                    }
                    text(row, width - 2, Signatures.LINE, style);
                    text(row, width - 1, signatory.name(), style);
                }
                cursor += 2;
            }
        }

        // --- tables -----------------------------------------------------------------------------------------

        private void table(Table table) {
            int headerTop = cursor;
            header(table);
            int headerBottom = cursor - 1;
            if (!frozen) {
                sheet.createFreezePane(table.frozenColumns(), headerBottom + 1);
                sheet.setRepeatingRows(new CellRangeAddress(headerTop, headerBottom, -1, -1));
                frozen = true;
            }
            for (int i = 0; i < table.rows().size(); i++) {
                dataRow(table, table.rows().get(i), table.separatorAfterIndex(i));
            }
            cursor++;
        }

        private void header(Table table) {
            List<Column> columns = table.columns();
            int size = table.fontSize();
            XSSFCellStyle style = styles.get(new StyleKey(true, false, size, null, Fill.LIGHT_GREY, Align.CENTER, null,
                    true, false, true));
            org.apache.poi.ss.usermodel.Row top = sheet.createRow(cursor);
            if (table.headerGroups().isEmpty()) {
                int lines = 1;
                for (int c = 0; c < columns.size(); c++) {
                    text(top, c, columns.get(c).header(), style);
                    lines = Math.max(lines, estimatedLines(columns.get(c).header(), columns.get(c).widthMm(), size));
                }
                height(top, lines, size);
                cursor++;
                return;
            }
            org.apache.poi.ss.usermodel.Row bottom = sheet.createRow(cursor + 1);
            int topLines = 1;
            int bottomLines = 1;
            for (int c = 0; c < columns.size(); c++) {
                HeaderGroup group = table.groupOf(c);
                Column column = columns.get(c);
                if (group == null) {
                    text(top, c, column.header(), style);
                    text(bottom, c, "", style);
                    merge(cursor, cursor + 1, c, c);
                } else {
                    text(top, c, c == group.firstColumn() ? group.label() : "", style);
                    if (c == group.firstColumn() && group.span() > 1) {
                        merge(cursor, cursor, c, group.lastColumn());
                    }
                    if (c == group.firstColumn()) {
                        topLines = Math.max(topLines, estimatedLines(group.label(), groupWidth(table, group), size));
                    }
                    text(bottom, c, column.header(), style);
                    bottomLines = Math.max(bottomLines, estimatedLines(column.header(), column.widthMm(), size));
                }
            }
            height(top, topLines, size);
            height(bottom, bottomLines, size);
            cursor += 2;
        }

        private void dataRow(Table table, Row row, boolean separator) {
            RowStyle style = row.style();
            int size = table.fontSize();
            String color = style.muted() ? Fonts.MUTED_COLOR : null;
            org.apache.poi.ss.usermodel.Row sheetRow = sheet.createRow(cursor);
            if (row.isSection()) {
                Cell only = row.cells().getFirst();
                XSSFCellStyle cellStyle = styles.get(new StyleKey(true, false, size, null,
                        only.fill() != null ? only.fill() : style.fill(), Align.LEFT, null, true, separator, false));
                text(sheetRow, 0, CellText.of(only.value(), null), cellStyle);
                for (int c = 1; c < table.columns().size(); c++) {
                    text(sheetRow, c, "", cellStyle);
                }
                if (table.columns().size() > 1) {
                    merge(cursor, cursor, 0, table.columns().size() - 1);
                }
                comment(sheetRow.getCell(0), only.comment());
                cursor++;
                return;
            }
            int lines = 1;
            for (int c = 0; c < table.columns().size(); c++) {
                Column column = table.columns().get(c);
                Cell cell = row.cells().get(c);
                String format = numberFormat(cell.value(), column.decimals());
                boolean wrap = cell.value() instanceof String;
                XSSFCellStyle cellStyle = styles.get(new StyleKey(style.bold() || cell.bold(), style.italic(), size,
                        color, cell.fill() != null ? cell.fill() : style.fill(), column.align(), format, true, separator,
                        wrap));
                org.apache.poi.ss.usermodel.Cell sheetCell = sheetRow.createCell(c);
                sheetCell.setCellStyle(cellStyle);
                value(sheetCell, cell.value());
                comment(sheetCell, cell.comment());
                if (wrap) {
                    lines = Math.max(lines, estimatedLines((String) cell.value(), column.widthMm(), size));
                }
            }
            height(sheetRow, lines, size);
            cursor++;
        }

        private static double groupWidth(Table table, HeaderGroup group) {
            double sum = 0;
            for (int c = group.firstColumn(); c <= group.lastColumn(); c++) {
                sum += table.columns().get(c).widthMm();
            }
            return sum;
        }

        private static void value(org.apache.poi.ss.usermodel.Cell cell, Object value) {
            switch (value) {
                case null -> cell.setBlank();
                case String text -> {
                    if (text.isEmpty()) {
                        cell.setBlank();
                    } else {
                        cell.setCellValue(text);
                    }
                }
                case BigDecimal number -> cell.setCellValue(number.doubleValue());
                case LocalDate date -> cell.setCellValue(date);
                case LocalDateTime dateTime -> cell.setCellValue(dateTime);
                case Boolean flag -> cell.setCellValue(CellText.of(flag, null));
                default -> throw new IllegalArgumentException("Unsupported cell value " + value.getClass().getName());
            }
        }

        private void comment(org.apache.poi.ss.usermodel.Cell cell, String text) {
            if (text == null) {
                return;
            }
            if (drawing == null) {
                drawing = sheet.createDrawingPatriarch();
            }
            CreationHelper helper = workbook.getCreationHelper();
            ClientAnchor anchor = helper.createClientAnchor();
            anchor.setCol1(cell.getColumnIndex() + 1);
            anchor.setCol2(cell.getColumnIndex() + 4);
            anchor.setRow1(cell.getRowIndex());
            anchor.setRow2(cell.getRowIndex() + 4);
            Comment comment = drawing.createCellComment(anchor);
            comment.setString(helper.createRichTextString(text));
            comment.setAuthor(COMMENT_AUTHOR);
            // SXSSF only remembers the comment on the cell; the note's own address is what Excel reads
            comment.setAddress(cell.getRowIndex(), cell.getColumnIndex());
            cell.setCellComment(comment);
        }

        // --- helpers ----------------------------------------------------------------------------------------

        /** A text over the whole sheet width on its own row. */
        private void merged(String text, XSSFCellStyle style, int lines) {
            org.apache.poi.ss.usermodel.Row row = sheet.createRow(cursor);
            text(row, 0, text, style);
            if (width > 1) {
                merge(cursor, cursor, 0, width - 1);
            }
            height(row, lines, style.getFont().getFontHeightInPoints());
            cursor++;
        }

        private static void text(org.apache.poi.ss.usermodel.Row row, int column, String text, XSSFCellStyle style) {
            org.apache.poi.ss.usermodel.Cell cell = row.createCell(column);
            cell.setCellStyle(style);
            if (text == null || text.isEmpty()) {
                cell.setBlank();
            } else {
                cell.setCellValue(text);
            }
        }

        private void merge(int firstRow, int lastRow, int firstColumn, int lastColumn) {
            if (firstRow != lastRow || firstColumn != lastColumn) {
                sheet.addMergedRegion(new CellRangeAddress(firstRow, lastRow, firstColumn, lastColumn));
            }
        }

        private double totalWidthMm() {
            double sum = 0;
            for (double mm : columnWidthsMm) {
                sum += mm;
            }
            return sum;
        }

        private static void height(org.apache.poi.ss.usermodel.Row row, int lines, int fontSize) {
            float single = Math.max(15f, fontSize * 1.35f);
            if (lines > 1 || fontSize > TABLE_FONT_DEFAULT) {
                row.setHeightInPoints(single * lines);
            }
        }
    }

    // --- styles ---------------------------------------------------------------------------------------------

    /** Everything that makes a cell style; equal keys share one workbook style (Excel allows ~64 000). */
    record StyleKey(boolean bold, boolean italic, int fontSize, String color, Fill fill, Align align, String format,
                    boolean border, boolean thickBottom, boolean wrap) {

        static StyleKey text(boolean bold, int fontSize, Align align, boolean wrap) {
            return new StyleKey(bold, false, fontSize, null, null, align, null, false, false, wrap);
        }
    }

    private static final class Styles {

        private final Workbook workbook;
        private final Map<StyleKey, XSSFCellStyle> styles = new HashMap<>();
        private final Map<String, XSSFFont> fonts = new HashMap<>();

        Styles(Workbook workbook) {
            this.workbook = workbook;
        }

        XSSFCellStyle get(StyleKey key) {
            return styles.computeIfAbsent(key, this::create);
        }

        private XSSFCellStyle create(StyleKey key) {
            XSSFCellStyle style = (XSSFCellStyle) workbook.createCellStyle();
            style.setFont(font(key));
            style.setAlignment(switch (key.align()) {
                case LEFT -> HorizontalAlignment.LEFT;
                case CENTER -> HorizontalAlignment.CENTER;
                case RIGHT -> HorizontalAlignment.RIGHT;
                case JUSTIFY -> HorizontalAlignment.JUSTIFY;
            });
            style.setVerticalAlignment(VerticalAlignment.CENTER);
            style.setWrapText(key.wrap());
            if (key.fill() != null) {
                style.setFillForegroundColor(new XSSFColor(key.fill().bytes()));
                style.setFillPattern(FillPatternType.SOLID_FOREGROUND);
            }
            if (key.format() != null) {
                style.setDataFormat(workbook.createDataFormat().getFormat(key.format()));
            }
            if (key.border()) {
                style.setBorderTop(BorderStyle.THIN);
                style.setBorderLeft(BorderStyle.THIN);
                style.setBorderRight(BorderStyle.THIN);
                style.setBorderBottom(key.thickBottom() ? BorderStyle.MEDIUM : BorderStyle.THIN);
            }
            return style;
        }

        private XSSFFont font(StyleKey key) {
            String id = key.bold() + "|" + key.italic() + "|" + key.fontSize() + "|" + key.color();
            return fonts.computeIfAbsent(id, ignored -> {
                XSSFFont font = (XSSFFont) workbook.createFont();
                font.setFontName(Fonts.FAMILY);
                font.setFontHeightInPoints((short) key.fontSize());
                font.setBold(key.bold());
                font.setItalic(key.italic());
                if (key.color() != null) {
                    font.setColor(new XSSFColor(new Fill(key.color()).bytes()));
                }
                return font;
            });
        }
    }
}
