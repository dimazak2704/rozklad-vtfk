package ua.vtc.rozklad.notification.documents;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.math.BigInteger;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Locale;
import java.util.stream.IntStream;
import org.apache.poi.xwpf.usermodel.LineSpacingRule;
import org.apache.poi.xwpf.usermodel.ParagraphAlignment;
import org.apache.poi.xwpf.usermodel.TableRowAlign;
import org.apache.poi.xwpf.usermodel.TableRowHeightRule;
import org.apache.poi.xwpf.usermodel.TableWidthType;
import org.apache.poi.xwpf.usermodel.XWPFDocument;
import org.apache.poi.xwpf.usermodel.XWPFParagraph;
import org.apache.poi.xwpf.usermodel.XWPFRun;
import org.apache.poi.xwpf.usermodel.XWPFTable;
import org.apache.poi.xwpf.usermodel.XWPFTableCell;
import org.apache.poi.xwpf.usermodel.XWPFTableRow;
import org.openxmlformats.schemas.wordprocessingml.x2006.main.CTBody;
import org.openxmlformats.schemas.wordprocessingml.x2006.main.CTFonts;
import org.openxmlformats.schemas.wordprocessingml.x2006.main.CTPPr;
import org.openxmlformats.schemas.wordprocessingml.x2006.main.CTPageMar;
import org.openxmlformats.schemas.wordprocessingml.x2006.main.CTPageSz;
import org.openxmlformats.schemas.wordprocessingml.x2006.main.CTSectPr;
import org.openxmlformats.schemas.wordprocessingml.x2006.main.CTTabStop;
import org.openxmlformats.schemas.wordprocessingml.x2006.main.CTTabs;
import org.openxmlformats.schemas.wordprocessingml.x2006.main.CTTblGrid;
import org.openxmlformats.schemas.wordprocessingml.x2006.main.CTTblLayoutType;
import org.openxmlformats.schemas.wordprocessingml.x2006.main.CTTblPr;
import org.openxmlformats.schemas.wordprocessingml.x2006.main.CTTblWidth;
import org.openxmlformats.schemas.wordprocessingml.x2006.main.CTTcPr;
import org.openxmlformats.schemas.wordprocessingml.x2006.main.STPageOrientation;
import org.openxmlformats.schemas.wordprocessingml.x2006.main.STTabJc;
import org.openxmlformats.schemas.wordprocessingml.x2006.main.STTblLayoutType;
import org.openxmlformats.schemas.wordprocessingml.x2006.main.STTblWidth;
import org.springframework.stereotype.Component;
import ua.vtc.rozklad.contracts.OrderKind;
import ua.vtc.rozklad.contracts.OrderRowType;
import ua.vtc.rozklad.contracts.events.OrderPayload;
import ua.vtc.rozklad.contracts.events.OrderPayload.Item;
import ua.vtc.rozklad.notification.text.UaDates;

/**
 * Order (розпорядження) as DOCX in the college layout (DOMAIN §8, photos in {@code seed/orders}):
 * A4 portrait, Times New Roman (LibreOffice in the container maps it to the metric twin Liberation
 * Serif), bold centred header lines, the changes table with merged «За розкладом» / «По заміні»
 * headers, merged «Пари не буде» / «ДОДАТКОВО» / «За розкладом» cells, the «ЗАМІНА АУДИТОРІЙ»
 * section, bold notes and the signature line. Rows are printed in the order core gave them (core
 * sorts them). The look follows the college's newest Word form (№70 of 04.12.2026) without its
 * flaws: columns are wide enough that «Пара» and «Ауд.» never break, header labels sit in the
 * middle of their cells, and long orders get a denser table so they stay on one page.
 */
@Component
public class OrderDocxRenderer {

    static final String FONT = "Times New Roman";
    /** Line under the heading (DOMAIN §8); core's {@code title} is the heading itself («РОЗПОРЯДЖЕННЯ №35»). */
    static final String SUBTITLE = "По коледжу про деякі зміни в розкладі занять";
    static final String ROOM_CHANGES_TITLE = "ЗАМІНА АУДИТОРІЙ";
    static final String NO_PAIR = "Пари не буде";
    static final String ADDITIONAL = "ДОДАТКОВО";
    static final String AS_SCHEDULED = "За розкладом";
    static final String FINISHED_REASON = "Вичит.";
    static final String MERGED = "Об’єднання підгруп";

    private static final Locale UK = Locale.forLanguageTag("uk");
    private static final int PAGE_WIDTH = 11906;
    private static final int PAGE_HEIGHT = 16838;
    /** 1.5 cm on every side: the 18 cm table sits in the middle of the page. */
    private static final int MARGIN = 850;
    /**
     * Група · Пара · дисципліна, викладач (за розкладом) · Причина · дисципліна, викладач (по заміні) · Ауд.
     * «Пара» and «Ауд.» in the 11 pt bold italic header need about 720 and 630 twips with the cell
     * padding, so they never break into «Пар/а» or «А/у/д» as in the college's own file.
     */
    static final int[] COLUMNS = {1000, 760, 1300, 1900, 1250, 1300, 1900, 795};
    static final int TABLE_WIDTH = IntStream.of(COLUMNS).sum();
    static final List<String> HEADER_LABELS = List.of("Група", "Пара", "За розкладом", "Причина заміни",
            "По заміні", "Ауд.");
    /** Word's default cell padding, as in the college's files: 0.19 cm at the sides, none at top and bottom. */
    private static final int CELL_PADDING_X = 108;
    private static final int CELL_PADDING_Y = 0;
    private static final int HEADER_FONT = 11;
    /** 32 pt: a two-line label («Причина / заміни», 2 × 12.65 pt) keeps some air above and below. */
    static final int HEADER_MIN_HEIGHT = 640;
    private static final int TEXT_FONT = 12;
    private static final int WEEKDAY_FONT = 13;
    private static final int TITLE_FONT = 14;
    private static final int NOTES_INDENT_LEFT = MARGIN;
    private static final int NOTES_INDENT_RIGHT = 567;
    /**
     * The signature is a narrower block under the notes, as in №70 and №35: the position starts 2.75 cm
     * inside the table (1.25 cm right of the notes), the name ends at a right tab 1.75 cm inside it.
     */
    static final int SIGNATURE_INDENT_LEFT = NOTES_INDENT_LEFT + 709;
    static final int SIGNATURE_TAB = TABLE_WIDTH - 992;
    /** Air above the signature: 16 pt under the notes (№70 of 03.12), 24 pt straight under the table. */
    static final int SIGNATURE_GAP_AFTER_NOTES = 320;
    static final int SIGNATURE_GAP_AFTER_TABLE = 480;

    /**
     * @param parentNumber number of the main order for an amendment (printed as «до розпорядження №N»);
     *                     {@code null} when unknown or for a main order
     */
    public byte[] render(OrderPayload order, Integer parentNumber) {
        try (XWPFDocument document = new XWPFDocument(); ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            setUpPage(document);
            header(document, order, parentNumber);
            Density density = Density.of(order);
            table(document, order, density);
            boolean hasNotes = notes(document, order.notes(), density);
            signature(document, order, density, hasNotes);
            document.write(out);
            return out.toByteArray();
        } catch (IOException e) {
            throw new UncheckedIOException("Cannot write order DOCX", e);
        }
    }

    private static void setUpPage(XWPFDocument document) {
        CTBody body = document.getDocument().getBody();
        CTSectPr section = body.isSetSectPr() ? body.getSectPr() : body.addNewSectPr();
        CTPageSz size = section.isSetPgSz() ? section.getPgSz() : section.addNewPgSz();
        size.setW(BigInteger.valueOf(PAGE_WIDTH));
        size.setH(BigInteger.valueOf(PAGE_HEIGHT));
        size.setOrient(STPageOrientation.PORTRAIT);
        CTPageMar margins = section.isSetPgMar() ? section.getPgMar() : section.addNewPgMar();
        margins.setLeft(BigInteger.valueOf(MARGIN));
        margins.setRight(BigInteger.valueOf(MARGIN));
        margins.setTop(BigInteger.valueOf(MARGIN));
        margins.setBottom(BigInteger.valueOf(MARGIN));
        margins.setHeader(BigInteger.valueOf(425));
        margins.setFooter(BigInteger.valueOf(425));
        margins.setGutter(BigInteger.ZERO);

        CTFonts fonts = CTFonts.Factory.newInstance();
        fonts.setAscii(FONT);
        fonts.setHAnsi(FONT);
        fonts.setCs(FONT);
        fonts.setEastAsia(FONT);
        document.createStyles().setDefaultFonts(fonts);
    }

    private static void header(XWPFDocument document, OrderPayload order, Integer parentNumber) {
        XWPFParagraph first = centered(document);
        String number = order.number() == null ? "№ ____" : "№" + order.number();
        if (order.kind() == OrderKind.AMENDMENT) {
            letterSpaced(first, "ДОПОВНЕННЯ");
            run(first, " " + number, TITLE_FONT, true);
            if (parentNumber != null) {
                run(centered(document), "до розпорядження №" + parentNumber, TEXT_FONT, true);
            }
        } else {
            letterSpaced(first, "РОЗПОРЯДЖЕННЯ");
            run(first, " " + number, TITLE_FONT, true);
        }
        run(centered(document), SUBTITLE, TEXT_FONT, true);
        run(centered(document), UaDates.orderDateLine(order.date()), TEXT_FONT, true);
        XWPFParagraph weekday = centered(document);
        weekday.setSpacingAfter(120);
        run(weekday, weekdayLine(order), WEEKDAY_FONT, true);
    }

    static String weekdayLine(OrderPayload order) {
        String weekday = order.weekdayLabel() == null || order.weekdayLabel().isBlank()
                ? UaDates.weekday(order.date()).toUpperCase(UK)
                : order.weekdayLabel();
        return order.parityLabel() == null || order.parityLabel().isBlank()
                ? weekday
                : weekday + " - " + order.parityLabel();
    }

    private static void table(XWPFDocument document, OrderPayload order, Density density) {
        XWPFTable table = document.createTable();
        table.removeRow(0);
        setUpTable(table);

        CellStyle body = new CellStyle(density.fontSize(), false, false, XWPFTableCell.XWPFVertAlign.TOP);

        XWPFTableRow head = newRow(table, HEADER_MIN_HEIGHT);
        head.setRepeatHeader(true);
        int[] headColumns = {0, 1, 2, 4, 5, 7};
        int[] headSpans = {1, 1, 2, 1, 2, 1};
        CellStyle headStyle = new CellStyle(HEADER_FONT, true, true, XWPFTableCell.XWPFVertAlign.CENTER);
        for (int i = 0; i < HEADER_LABELS.size(); i++) {
            writeCell(head, new CellSpec(HEADER_LABELS.get(i), headColumns[i], headSpans[i], false,
                    ParagraphAlignment.CENTER), headStyle);
        }

        for (Item item : order.items()) {
            XWPFTableRow row = newRow(table, density.rowHeight());
            rowCells(item).forEach(cell -> writeCell(row, cell, body));
        }

        emptyRow(table, density, body);
        XWPFTableRow sectionRow = newRow(table, density.rowHeight());
        writeCell(sectionRow, new CellSpec(ROOM_CHANGES_TITLE, 0, COLUMNS.length, false, ParagraphAlignment.CENTER),
                new CellStyle(density.fontSize(), false, false, XWPFTableCell.XWPFVertAlign.CENTER));
        if (order.roomChanges().isEmpty()) {
            emptyRow(table, density, body);
        }
        for (Item item : order.roomChanges()) {
            XWPFTableRow row = newRow(table, density.rowHeight());
            rowCells(item).forEach(cell -> writeCell(row, cell, body));
        }
    }

    /**
     * Printed table lines without the header: every row counts as many lines as its tallest cell
     * (explicit line breaks plus an estimate of wrapping at 12 pt), plus the separator, the
     * «ЗАМІНА АУДИТОРІЙ» row and the room rows (or the empty placeholder row).
     */
    static int tableLines(OrderPayload order) {
        int lines = order.items().stream().mapToInt(OrderDocxRenderer::rowLines).sum();
        lines += 2;
        lines += order.roomChanges().isEmpty()
                ? 1
                : order.roomChanges().stream().mapToInt(OrderDocxRenderer::rowLines).sum();
        return lines;
    }

    private static int rowLines(Item item) {
        return rowCells(item).stream().mapToInt(OrderDocxRenderer::cellLines).max().orElse(1);
    }

    private static int cellLines(CellSpec spec) {
        int available = IntStream.range(spec.fromColumn(), spec.fromColumn() + spec.span())
                .map(column -> COLUMNS[column]).sum() - 2 * CELL_PADDING_X;
        int lines = 0;
        for (String line : lines(spec.text(), spec.slashSeparatesLines())) {
            lines += Math.max(1, (textWidth(line) + available - 1) / available);
        }
        return Math.max(1, lines);
    }

    /**
     * Rough width of a line in TNR 12 pt, in twips, a little on the wide side (real widths: «Михальчишина»
     * 1594, «Крисак Л. (п.)» 1429, «Можаровська О.Е.» 1898). Only decides how dense the table is.
     */
    static int textWidth(String text) {
        int width = 0;
        for (int i = 0; i < text.length(); i++) {
            char c = text.charAt(i);
            if (c == ' ') {
                width += 60;
            } else if (".,:;()/-–—'’".indexOf(c) >= 0) {
                width += 80;
            } else if (Character.isDigit(c)) {
                width += 120;
            } else if (Character.isUpperCase(c) || "мшщжюфМШЩЖЮФ".indexOf(c) >= 0) {
                width += 175;
            } else {
                width += 125;
            }
        }
        return width;
    }

    /** Cells of one order row by its type (DOMAIN §8). */
    static List<CellSpec> rowCells(Item item) {
        List<CellSpec> cells = new ArrayList<>(8);
        cells.add(new CellSpec(item.groupCode(), 0, 1, false, ParagraphAlignment.LEFT));
        cells.add(new CellSpec(item.pairLabel(), 1, 1, false, ParagraphAlignment.LEFT));
        switch (item.rowType()) {
            case ADDITIONAL -> cells.add(new CellSpec(ADDITIONAL, 2, 2, false, ParagraphAlignment.LEFT));
            case AS_SCHEDULED -> cells.add(new CellSpec(AS_SCHEDULED, 2, 2, false, ParagraphAlignment.LEFT));
            default -> {
                cells.add(new CellSpec(item.fromDiscipline(), 2, 1, false, ParagraphAlignment.LEFT));
                cells.add(new CellSpec(item.fromTeacher(), 3, 1, true, ParagraphAlignment.LEFT));
            }
        }
        String reason = item.rowType() == OrderRowType.FINISHED && isBlank(item.reasonText())
                ? FINISHED_REASON
                : item.reasonText();
        cells.add(new CellSpec(reason, 4, 1, false, ParagraphAlignment.LEFT));
        if (item.rowType() == OrderRowType.CANCELLATION) {
            cells.add(new CellSpec(NO_PAIR, 5, 2, false, ParagraphAlignment.LEFT));
        } else if (item.rowType() == OrderRowType.MERGE_SUBGROUPS) {
            cells.add(new CellSpec(merged(item), 5, 2, false, ParagraphAlignment.LEFT));
        } else {
            cells.add(new CellSpec(item.toDiscipline(), 5, 1, false, ParagraphAlignment.LEFT));
            cells.add(new CellSpec(item.toTeacher(), 6, 1, true, ParagraphAlignment.LEFT));
        }
        cells.add(new CellSpec(item.roomText(), 7, 1, true, ParagraphAlignment.LEFT));
        return cells;
    }

    /** «Об’єднання підгруп: Ін.мова (Можаровська) — обидві підгрупи» (typographic apostrophe, as in «П’ЯТНИЦЯ»). */
    static String merged(Item item) {
        StringBuilder text = new StringBuilder(MERGED);
        boolean discipline = !isBlank(item.toDiscipline());
        boolean teacher = !isBlank(item.toTeacher());
        if (discipline || teacher) {
            text.append(':');
        }
        if (discipline) {
            text.append(' ').append(item.toDiscipline().strip());
        }
        if (teacher) {
            text.append(discipline ? " (" + item.toTeacher().strip() + ")" : " " + item.toTeacher().strip());
        }
        return text.append(" — обидві підгрупи").toString();
    }

    private static void setUpTable(XWPFTable table) {
        table.setWidthType(TableWidthType.DXA);
        table.setWidth(Integer.toString(TABLE_WIDTH));
        table.setTableAlignment(TableRowAlign.CENTER);
        table.setCellMargins(CELL_PADDING_Y, CELL_PADDING_X, CELL_PADDING_Y, CELL_PADDING_X);
        table.setTopBorder(XWPFTable.XWPFBorderType.SINGLE, 4, 0, "000000");
        table.setBottomBorder(XWPFTable.XWPFBorderType.SINGLE, 4, 0, "000000");
        table.setLeftBorder(XWPFTable.XWPFBorderType.SINGLE, 4, 0, "000000");
        table.setRightBorder(XWPFTable.XWPFBorderType.SINGLE, 4, 0, "000000");
        table.setInsideHBorder(XWPFTable.XWPFBorderType.SINGLE, 4, 0, "000000");
        table.setInsideVBorder(XWPFTable.XWPFBorderType.SINGLE, 4, 0, "000000");
        CTTblPr properties = table.getCTTbl().getTblPr();
        CTTblLayoutType layout = properties.isSetTblLayout() ? properties.getTblLayout() : properties.addNewTblLayout();
        layout.setType(STTblLayoutType.FIXED);
        CTTblGrid grid = table.getCTTbl().getTblGrid() != null
                ? table.getCTTbl().getTblGrid()
                : table.getCTTbl().addNewTblGrid();
        while (grid.sizeOfGridColArray() > 0) {
            grid.removeGridCol(0);
        }
        for (int width : COLUMNS) {
            grid.addNewGridCol().setW(BigInteger.valueOf(width));
        }
    }

    private static XWPFTableRow newRow(XWPFTable table, int minHeight) {
        XWPFTableRow row = table.insertNewTableRow(table.getNumberOfRows());
        row.setHeight(minHeight);
        row.setHeightRule(TableRowHeightRule.AT_LEAST);
        row.setCantSplitRow(true);
        return row;
    }

    /** Separator / placeholder row: eight empty cells, so every column line runs through it. */
    private static void emptyRow(XWPFTable table, Density density, CellStyle style) {
        XWPFTableRow row = newRow(table, density.rowHeight());
        for (int column = 0; column < COLUMNS.length; column++) {
            writeCell(row, new CellSpec(null, column, 1, false, ParagraphAlignment.LEFT), style);
        }
    }

    private static void writeCell(XWPFTableRow row, CellSpec spec, CellStyle style) {
        XWPFTableCell cell = row.addNewTableCell();
        CTTcPr properties = cell.getCTTc().isSetTcPr() ? cell.getCTTc().getTcPr() : cell.getCTTc().addNewTcPr();
        CTTblWidth width = properties.isSetTcW() ? properties.getTcW() : properties.addNewTcW();
        width.setType(STTblWidth.DXA);
        width.setW(BigInteger.valueOf(IntStream.range(spec.fromColumn(), spec.fromColumn() + spec.span())
                .map(column -> COLUMNS[column]).sum()));
        if (spec.span() > 1) {
            (properties.isSetGridSpan() ? properties.getGridSpan() : properties.addNewGridSpan())
                    .setVal(BigInteger.valueOf(spec.span()));
        }
        cell.setVerticalAlignment(style.verticalAlign());
        XWPFParagraph paragraph = cell.getParagraphs().isEmpty() ? cell.addParagraph() : cell.getParagraphs().getFirst();
        compact(paragraph);
        paragraph.setAlignment(spec.align());
        List<String> lines = lines(spec.text(), spec.slashSeparatesLines());
        for (int i = 0; i < lines.size(); i++) {
            XWPFRun run = run(paragraph, lines.get(i), style.fontSize(), style.bold());
            run.setItalic(style.italic());
            if (i < lines.size() - 1) {
                run.addBreak();
            }
        }
    }

    /**
     * Cell text → printed lines. Two subgroups come as {@code Харченко О./Михальчук} or
     * {@code 304/309}; the college prints them one under another, so teacher and room cells break at
     * «/».
     */
    static List<String> lines(String text, boolean slashSeparatesLines) {
        if (isBlank(text)) {
            return List.of();
        }
        List<String> lines = new ArrayList<>();
        for (String line : text.strip().split("\\R")) {
            if (slashSeparatesLines) {
                Arrays.stream(line.split("/")).map(String::strip).filter(part -> !part.isEmpty())
                        .forEach(lines::add);
            } else if (!line.isBlank()) {
                lines.add(line.strip());
            }
        }
        return lines;
    }

    /** Notes in bold, two points above the table text (14 pt next to the 12 pt table, as in №70). */
    private static boolean notes(XWPFDocument document, List<String> notes, Density density) {
        boolean first = true;
        for (String note : notes) {
            if (isBlank(note)) {
                continue;
            }
            XWPFParagraph paragraph = document.createParagraph();
            compact(paragraph);
            paragraph.setIndentationLeft(NOTES_INDENT_LEFT);
            paragraph.setIndentationRight(NOTES_INDENT_RIGHT);
            if (first) {
                paragraph.setSpacingBefore(240);
                first = false;
            }
            run(paragraph, note.strip(), density.notesFontSize(), true);
        }
        return !first;
    }

    /** Signature in bold, one point above the table text (13 pt next to the 12 pt table). */
    private static void signature(XWPFDocument document, OrderPayload order, Density density, boolean afterNotes) {
        boolean hasPosition = !isBlank(order.signatoryPosition());
        boolean hasName = !isBlank(order.signatoryName());
        if (!hasPosition && !hasName) {
            return;
        }
        XWPFParagraph paragraph = document.createParagraph();
        compact(paragraph);
        paragraph.setIndentationLeft(SIGNATURE_INDENT_LEFT);
        paragraph.setSpacingBefore(afterNotes ? SIGNATURE_GAP_AFTER_NOTES : SIGNATURE_GAP_AFTER_TABLE);
        CTPPr properties = paragraph.getCTP().isSetPPr() ? paragraph.getCTP().getPPr() : paragraph.getCTP().addNewPPr();
        CTTabs tabs = properties.isSetTabs() ? properties.getTabs() : properties.addNewTabs();
        CTTabStop stop = tabs.addNewTab();
        stop.setVal(STTabJc.RIGHT);
        stop.setPos(BigInteger.valueOf(SIGNATURE_TAB));
        if (hasPosition) {
            run(paragraph, order.signatoryPosition().strip(), density.signatureFontSize(), true);
        }
        if (hasName) {
            XWPFRun name = paragraph.createRun();
            name.addTab();
            style(name, density.signatureFontSize(), true);
            name.setText(order.signatoryName().strip());
        }
    }

    private static XWPFParagraph centered(XWPFDocument document) {
        XWPFParagraph paragraph = document.createParagraph();
        compact(paragraph);
        paragraph.setAlignment(ParagraphAlignment.CENTER);
        return paragraph;
    }

    /**
     * «Р О З П О Р Я Д Ж Е Н Н Я» as in the college form, but as real letter spacing (text stays searchable).
     * Word adds the spacing after every letter of the run, so the last letter goes into its own run
     * without it: otherwise the gap before «№70» would look like two spaces and the line would sit off centre.
     */
    private static void letterSpaced(XWPFParagraph paragraph, String word) {
        if (word.isEmpty()) {
            return;
        }
        int last = word.length() - Character.charCount(word.codePointBefore(word.length()));
        run(paragraph, word.substring(0, last), TITLE_FONT, true).setCharacterSpacing(80);
        run(paragraph, word.substring(last), TITLE_FONT, true);
    }

    private static void compact(XWPFParagraph paragraph) {
        paragraph.setSpacingBefore(0);
        paragraph.setSpacingAfter(0);
        paragraph.setSpacingBetween(1.0, LineSpacingRule.AUTO);
    }

    private static XWPFRun run(XWPFParagraph paragraph, String text, int size, boolean bold) {
        XWPFRun run = paragraph.createRun();
        style(run, size, bold);
        run.setText(text);
        return run;
    }

    private static void style(XWPFRun run, int size, boolean bold) {
        run.setFontFamily(FONT);
        run.setFontSize(size);
        run.setBold(bold);
        run.setLang("uk-UA");
    }

    private static boolean isBlank(String text) {
        return text == null || text.isBlank();
    }

    /** One cell of a row: text, first grid column, merged column count. */
    record CellSpec(String text, int fromColumn, int span, boolean slashSeparatesLines, ParagraphAlignment align) {
    }

    private record CellStyle(int fontSize, boolean bold, boolean italic, XWPFTableCell.XWPFVertAlign verticalAlign) {
    }

    /**
     * Body font and minimum row height of the table. The table is set like the college's №70 (12 pt,
     * 16 pt rows) whenever the whole order fits one A4 page that way; a longer order gets denser so it
     * stays on one page, as the college itself does in its long orders (№105 is about 10 pt). An
     * order too long even for 10 pt continues on page 2 under the repeated header.
     */
    enum Density {
        NORMAL(12, 320),
        COMPACT(11, 300),
        DENSE(10, 280);

        /** Usable page height with a 5 % reserve for the estimate. */
        private static final int PAGE_BUDGET = (PAGE_HEIGHT - 2 * MARGIN) * 95 / 100;
        /** Title block (four lines + the gap under it), header row and the signature line, in twips. */
        private static final int FIXED_HEIGHT = 1300 + HEADER_MIN_HEIGHT + 300;
        /** One extra title line for an amendment («до розпорядження №N»). */
        private static final int AMENDMENT_LINE = 280;
        /** Word draws a 12 pt row 16.5 pt tall (borders included), 10 twips over the minimum height. */
        private static final int ROW_BORDER = 10;
        private static final int NOTES_WIDTH = TABLE_WIDTH - NOTES_INDENT_LEFT - NOTES_INDENT_RIGHT;

        private final int fontSize;
        private final int rowHeight;

        Density(int fontSize, int rowHeight) {
            this.fontSize = fontSize;
            this.rowHeight = rowHeight;
        }

        static Density of(OrderPayload order) {
            List<String> notes = order.notes().stream().filter(note -> !isBlank(note)).map(String::strip).toList();
            int fixed = FIXED_HEIGHT + (order.kind() == OrderKind.AMENDMENT ? AMENDMENT_LINE : 0)
                    + (notes.isEmpty() ? SIGNATURE_GAP_AFTER_TABLE : SIGNATURE_GAP_AFTER_NOTES);
            int lines = tableLines(order);
            for (Density density : values()) {
                int height = fixed + density.notesHeight(notes) + lines * (density.rowHeight + ROW_BORDER);
                if (height <= PAGE_BUDGET) {
                    return density;
                }
            }
            return DENSE;
        }

        /**
         * Notes in bold at {@link #notesFontSize()}: bold 14 pt is about 1.25 times as wide as the 12 pt
         * regular estimate, smaller sizes scale with it; a line is 1.15 of the size plus a little reserve.
         */
        private int notesHeight(List<String> notes) {
            if (notes.isEmpty()) {
                return 0;
            }
            int size = notesFontSize();
            int lines = notes.stream()
                    .mapToInt(note -> Math.max(1, (textWidth(note) * 5 * size / 56 + NOTES_WIDTH - 1) / NOTES_WIDTH))
                    .sum();
            return 240 + lines * (23 * size + 3);
        }

        int fontSize() {
            return fontSize;
        }

        /** The college shrinks the notes together with the table (№105: about 10 pt table, 12 pt notes). */
        int notesFontSize() {
            return fontSize + 2;
        }

        int signatureFontSize() {
            return fontSize + 1;
        }

        int rowHeight() {
            return rowHeight;
        }
    }
}
