package ua.vtc.rozklad.officedocs;

import java.io.IOException;
import java.io.OutputStream;
import java.math.BigInteger;
import java.util.List;
import java.util.Locale;
import org.apache.poi.xwpf.model.XWPFHeaderFooterPolicy;
import org.apache.poi.xwpf.usermodel.LineSpacingRule;
import org.apache.poi.xwpf.usermodel.ParagraphAlignment;
import org.apache.poi.xwpf.usermodel.TableRowAlign;
import org.apache.poi.xwpf.usermodel.TableRowHeightRule;
import org.apache.poi.xwpf.usermodel.TableWidthType;
import org.apache.poi.xwpf.usermodel.XWPFDocument;
import org.apache.poi.xwpf.usermodel.XWPFHeader;
import org.apache.poi.xwpf.usermodel.XWPFParagraph;
import org.apache.poi.xwpf.usermodel.XWPFRun;
import org.apache.poi.xwpf.usermodel.XWPFTable;
import org.apache.poi.xwpf.usermodel.XWPFTableCell;
import org.apache.poi.xwpf.usermodel.XWPFTableRow;
import javax.xml.namespace.QName;
import org.apache.xmlbeans.XmlCursor;
import org.apache.xmlbeans.XmlObject;
import org.openxmlformats.schemas.wordprocessingml.x2006.main.CTBody;
import org.openxmlformats.schemas.wordprocessingml.x2006.main.CTBorder;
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
import org.openxmlformats.schemas.wordprocessingml.x2006.main.CTTcBorders;
import org.openxmlformats.schemas.wordprocessingml.x2006.main.CTTcPr;
import org.openxmlformats.schemas.wordprocessingml.x2006.main.STBorder;
import org.openxmlformats.schemas.wordprocessingml.x2006.main.STMerge;
import org.openxmlformats.schemas.wordprocessingml.x2006.main.STPageOrientation;
import org.openxmlformats.schemas.wordprocessingml.x2006.main.STTabJc;
import org.openxmlformats.schemas.wordprocessingml.x2006.main.STTblLayoutType;
import org.openxmlformats.schemas.wordprocessingml.x2006.main.STTblWidth;

/**
 * Writes a {@link ReportDocument} as DOCX (Word 2007+): A4 with the document's orientation and margins, Times New
 * Roman, tables with a fixed grid, grouped and repeated headers, row fills and bold separator rules, signature
 * lines on tab stops and an optional diagonal watermark. Sections after the first start on a new page. The DOCX
 * is also the source of the PDF (notification converts it with LibreOffice), so it stays plain: no fields, no
 * floating objects except the watermark.
 */
public final class DocxReportWriter implements ReportWriter {

    public static final String MEDIA_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

    static final String LEGEND_TITLE = "Умовні позначення";
    static final String WATERMARK_FILL = "#F4B6B6";
    static final int SEPARATOR_SIZE = 12;
    private static final int BORDER_SIZE = 4;
    private static final double TWIPS_PER_MM = 1440 / 25.4;
    private static final int CELL_MARGIN = 70;
    private static final int ROW_MIN_HEIGHT = 280;
    private static final int BLOCK_GAP = 160;
    private static final int SIGNATURE_SIZE = 14;
    private static final String LANG = "uk-UA";
    private static final String VML = "declare namespace v='urn:schemas-microsoft-com:vml' ";

    @Override
    public String mediaType() {
        return MEDIA_TYPE;
    }

    @Override
    public String extension() {
        return "docx";
    }

    @Override
    public void write(ReportDocument document, OutputStream out) throws IOException {
        try (XWPFDocument docx = new XWPFDocument()) {
            setUpPage(docx, document.page());
            docx.getProperties().getCoreProperties().setTitle(document.title());
            docx.getProperties().getCoreProperties().setCreator("Розклад ВТФК");
            int contentWidth = twips(document.page().contentWidthMm());
            List<Section> sections = document.sections();
            for (int i = 0; i < sections.size(); i++) {
                if (i > 0) {
                    pageBreak(docx);
                }
                for (Block block : sections.get(i).blocks()) {
                    write(docx, block, contentWidth);
                }
            }
            if (!document.legend().isEmpty()) {
                legend(docx, document.legend(), contentWidth);
            }
            if (document.hasWatermark()) {
                watermark(docx, document.watermark(), document.page());
            }
            docx.write(out);
        }
    }

    static int twips(double mm) {
        return (int) Math.round(mm * TWIPS_PER_MM);
    }

    private static void write(XWPFDocument docx, Block block, int contentWidth) {
        switch (block) {
            case Title title -> title(docx, title);
            case KeyValueHeader header -> keyValues(docx, header);
            case Table table -> table(docx, table, contentWidth);
            case Paragraph paragraph -> paragraph(docx, paragraph);
            case Signatures signatures -> signatures(docx, signatures, contentWidth);
            case PageBreak ignored -> pageBreak(docx);
        }
    }

    private static void setUpPage(XWPFDocument docx, PageSetup page) {
        CTBody body = docx.getDocument().getBody();
        CTSectPr section = body.isSetSectPr() ? body.getSectPr() : body.addNewSectPr();
        CTPageSz size = section.isSetPgSz() ? section.getPgSz() : section.addNewPgSz();
        size.setW(BigInteger.valueOf(twips(page.pageWidthMm())));
        size.setH(BigInteger.valueOf(twips(page.pageHeightMm())));
        size.setOrient(page.landscape() ? STPageOrientation.LANDSCAPE : STPageOrientation.PORTRAIT);
        CTPageMar margins = section.isSetPgMar() ? section.getPgMar() : section.addNewPgMar();
        margins.setTop(BigInteger.valueOf(twips(page.marginTopMm())));
        margins.setRight(BigInteger.valueOf(twips(page.marginRightMm())));
        margins.setBottom(BigInteger.valueOf(twips(page.marginBottomMm())));
        margins.setLeft(BigInteger.valueOf(twips(page.marginLeftMm())));
        margins.setHeader(BigInteger.valueOf(425));
        margins.setFooter(BigInteger.valueOf(425));
        margins.setGutter(BigInteger.ZERO);

        CTFonts fonts = CTFonts.Factory.newInstance();
        fonts.setAscii(Fonts.FAMILY);
        fonts.setHAnsi(Fonts.FAMILY);
        fonts.setCs(Fonts.FAMILY);
        fonts.setEastAsia(Fonts.FAMILY);
        docx.createStyles().setDefaultFonts(fonts);
    }

    private static void title(XWPFDocument docx, Title title) {
        XWPFParagraph heading = paragraph(docx, ParagraphAlignment.CENTER);
        lines(heading, title.text(), Fonts.TITLE_SIZE, true, false, null);
        for (String subtitle : title.subtitles()) {
            lines(paragraph(docx, ParagraphAlignment.CENTER), subtitle, Fonts.SUBTITLE_SIZE, false, false, null);
        }
        gap(docx);
    }

    private static void keyValues(XWPFDocument docx, KeyValueHeader header) {
        for (KeyValueHeader.Entry entry : header.entries()) {
            XWPFParagraph line = paragraph(docx, ParagraphAlignment.LEFT);
            run(line, entry.value().isEmpty() ? entry.label() : entry.label() + ": ", Fonts.TEXT_SIZE, true, false,
                    null);
            if (!entry.value().isEmpty()) {
                lines(line, entry.value(), Fonts.TEXT_SIZE, false, false, null);
            }
        }
        gap(docx);
    }

    private static void paragraph(XWPFDocument docx, Paragraph block) {
        XWPFParagraph paragraph = paragraph(docx, alignment(block.align()));
        paragraph.setSpacingAfter(BLOCK_GAP / 2);
        lines(paragraph, block.text(), block.fontSize(), block.bold(), block.italic(), null);
    }

    private static void signatures(XWPFDocument docx, Signatures signatures, int contentWidth) {
        List<Signatures.Signatory> signatories = signatures.signatories();
        for (int i = 0; i < signatories.size(); i++) {
            Signatures.Signatory signatory = signatories.get(i);
            XWPFParagraph line = paragraph(docx, ParagraphAlignment.LEFT);
            line.setSpacingBefore(i == 0 ? 480 : 240);
            // the signature lines of one block stay on one page
            line.setKeepNext(i < signatories.size() - 1);
            CTPPr properties = line.getCTP().isSetPPr() ? line.getCTP().getPPr() : line.getCTP().addNewPPr();
            CTTabs tabs = properties.isSetTabs() ? properties.getTabs() : properties.addNewTabs();
            tab(tabs, STTabJc.LEFT, contentWidth / 2);
            tab(tabs, STTabJc.RIGHT, contentWidth);
            run(line, signatory.position(), SIGNATURE_SIZE, false, false, null);
            tabbed(line, Signatures.LINE);
            if (!signatory.name().isEmpty()) {
                tabbed(line, signatory.name());
            }
        }
    }

    private static void tab(CTTabs tabs, STTabJc.Enum kind, int position) {
        CTTabStop stop = tabs.addNewTab();
        stop.setVal(kind);
        stop.setPos(BigInteger.valueOf(position));
    }

    private static void pageBreak(XWPFDocument docx) {
        XWPFParagraph paragraph = paragraph(docx, ParagraphAlignment.LEFT);
        paragraph.setPageBreak(true);
    }

    private static void legend(XWPFDocument docx, List<LegendEntry> legend, int contentWidth) {
        XWPFParagraph heading = paragraph(docx, ParagraphAlignment.LEFT);
        heading.setSpacingBefore(BLOCK_GAP);
        heading.setKeepNext(true);
        run(heading, LEGEND_TITLE, Fonts.TEXT_SIZE, true, false, null);
        table(docx, Legends.table(legend), contentWidth);
    }

    // --- tables ---------------------------------------------------------------------------------------------

    private static void table(XWPFDocument docx, Table table, int contentWidth) {
        int[] widths = gridWidths(table, contentWidth);
        XWPFTable grid = docx.createTable();
        grid.removeRow(0);
        setUpTable(grid, widths);
        header(grid, table, widths);
        for (int i = 0; i < table.rows().size(); i++) {
            dataRow(grid, table, table.rows().get(i), widths, table.separatorAfterIndex(i));
        }
        // Word joins two tables without a paragraph between them into one
        gap(docx);
    }

    /** Column widths in twips, scaled down proportionally when the table is wider than the page. */
    static int[] gridWidths(Table table, int contentWidth) {
        int[] widths = table.columns().stream().mapToInt(column -> twips(column.widthMm())).toArray();
        long total = 0;
        for (int width : widths) {
            total += width;
        }
        if (total > contentWidth) {
            double factor = (double) contentWidth / total;
            for (int i = 0; i < widths.length; i++) {
                widths[i] = Math.max(1, (int) Math.floor(widths[i] * factor));
            }
        }
        return widths;
    }

    private static void setUpTable(XWPFTable grid, int[] widths) {
        int total = 0;
        for (int width : widths) {
            total += width;
        }
        grid.setWidthType(TableWidthType.DXA);
        grid.setWidth(Integer.toString(total));
        grid.setTableAlignment(TableRowAlign.CENTER);
        grid.setCellMargins(0, CELL_MARGIN, 0, CELL_MARGIN);
        grid.setTopBorder(XWPFTable.XWPFBorderType.SINGLE, BORDER_SIZE, 0, "000000");
        grid.setBottomBorder(XWPFTable.XWPFBorderType.SINGLE, BORDER_SIZE, 0, "000000");
        grid.setLeftBorder(XWPFTable.XWPFBorderType.SINGLE, BORDER_SIZE, 0, "000000");
        grid.setRightBorder(XWPFTable.XWPFBorderType.SINGLE, BORDER_SIZE, 0, "000000");
        grid.setInsideHBorder(XWPFTable.XWPFBorderType.SINGLE, BORDER_SIZE, 0, "000000");
        grid.setInsideVBorder(XWPFTable.XWPFBorderType.SINGLE, BORDER_SIZE, 0, "000000");
        CTTblPr properties = grid.getCTTbl().getTblPr();
        CTTblLayoutType layout = properties.isSetTblLayout() ? properties.getTblLayout() : properties.addNewTblLayout();
        layout.setType(STTblLayoutType.FIXED);
        CTTblGrid columns = grid.getCTTbl().getTblGrid() != null
                ? grid.getCTTbl().getTblGrid()
                : grid.getCTTbl().addNewTblGrid();
        while (columns.sizeOfGridColArray() > 0) {
            columns.removeGridCol(0);
        }
        for (int width : widths) {
            columns.addNewGridCol().setW(BigInteger.valueOf(width));
        }
    }

    private static void header(XWPFTable grid, Table table, int[] widths) {
        List<Column> columns = table.columns();
        int size = table.fontSize();
        XWPFTableRow top = newRow(grid, true);
        if (table.headerGroups().isEmpty()) {
            for (int c = 0; c < columns.size(); c++) {
                headerCell(top, columns.get(c).header(), c, 1, widths, size, null);
            }
            return;
        }
        XWPFTableRow bottom = newRow(grid, true);
        for (int c = 0; c < columns.size(); c++) {
            HeaderGroup group = table.groupOf(c);
            if (group == null) {
                headerCell(top, columns.get(c).header(), c, 1, widths, size, STMerge.RESTART);
                headerCell(bottom, "", c, 1, widths, size, STMerge.CONTINUE);
            } else {
                if (group.firstColumn() == c) {
                    headerCell(top, group.label(), c, group.span(), widths, size, null);
                }
                headerCell(bottom, columns.get(c).header(), c, 1, widths, size, null);
            }
        }
    }

    private static void headerCell(XWPFTableRow row, String text, int firstColumn, int span, int[] widths, int size,
                                   STMerge.Enum verticalMerge) {
        XWPFTableCell cell = cell(row, firstColumn, span, widths);
        if (verticalMerge != null) {
            CTTcPr properties = properties(cell);
            if (verticalMerge == STMerge.RESTART) {
                properties.addNewVMerge().setVal(STMerge.RESTART);
            } else {
                properties.addNewVMerge();
            }
        }
        cell.setColor(Fill.LIGHT_GREY.rgb());
        XWPFParagraph paragraph = cellParagraph(cell, ParagraphAlignment.CENTER);
        if (!text.isEmpty()) {
            lines(paragraph, text, size, true, false, null);
        }
    }

    private static void dataRow(XWPFTable grid, Table table, Row row, int[] widths, boolean separator) {
        XWPFTableRow tableRow = newRow(grid, false);
        RowStyle style = row.style();
        String color = style.muted() ? Fonts.MUTED_COLOR : null;
        if (row.isSection()) {
            Cell only = row.cells().getFirst();
            XWPFTableCell cell = cell(tableRow, 0, widths.length, widths);
            fill(cell, only.fill() != null ? only.fill() : style.fill());
            lines(cellParagraph(cell, ParagraphAlignment.LEFT), CellText.of(only.value(), null), table.fontSize(),
                    true, false, null);
            if (separator) {
                bottomRule(cell);
            }
            return;
        }
        for (int c = 0; c < widths.length; c++) {
            Column column = table.columns().get(c);
            Cell value = row.cells().get(c);
            XWPFTableCell cell = cell(tableRow, c, 1, widths);
            fill(cell, value.fill() != null ? value.fill() : style.fill());
            XWPFParagraph paragraph = cellParagraph(cell, alignment(column.align()));
            String text = CellText.of(value.value(), column.decimals());
            if (!text.isEmpty()) {
                lines(paragraph, text, table.fontSize(), style.bold() || value.bold(), style.italic(), color);
            }
            if (separator) {
                bottomRule(cell);
            }
        }
    }

    private static XWPFTableRow newRow(XWPFTable grid, boolean header) {
        XWPFTableRow row = grid.insertNewTableRow(grid.getNumberOfRows());
        row.setHeight(ROW_MIN_HEIGHT);
        row.setHeightRule(TableRowHeightRule.AT_LEAST);
        row.setCantSplitRow(true);
        if (header) {
            row.setRepeatHeader(true);
        }
        return row;
    }

    private static XWPFTableCell cell(XWPFTableRow row, int firstColumn, int span, int[] widths) {
        XWPFTableCell cell = row.addNewTableCell();
        CTTcPr properties = properties(cell);
        int width = 0;
        for (int c = firstColumn; c < firstColumn + span; c++) {
            width += widths[c];
        }
        (properties.isSetTcW() ? properties.getTcW() : properties.addNewTcW()).setW(BigInteger.valueOf(width));
        properties.getTcW().setType(STTblWidth.DXA);
        if (span > 1) {
            (properties.isSetGridSpan() ? properties.getGridSpan() : properties.addNewGridSpan())
                    .setVal(BigInteger.valueOf(span));
        }
        cell.setVerticalAlignment(XWPFTableCell.XWPFVertAlign.CENTER);
        return cell;
    }

    private static CTTcPr properties(XWPFTableCell cell) {
        return cell.getCTTc().isSetTcPr() ? cell.getCTTc().getTcPr() : cell.getCTTc().addNewTcPr();
    }

    private static XWPFParagraph cellParagraph(XWPFTableCell cell, ParagraphAlignment alignment) {
        XWPFParagraph paragraph = cell.getParagraphs().isEmpty() ? cell.addParagraph() : cell.getParagraphs().getFirst();
        compact(paragraph);
        paragraph.setAlignment(alignment);
        return paragraph;
    }

    private static void fill(XWPFTableCell cell, Fill fill) {
        if (fill != null) {
            cell.setColor(fill.rgb());
        }
    }

    private static void bottomRule(XWPFTableCell cell) {
        CTTcPr properties = properties(cell);
        CTTcBorders borders = properties.isSetTcBorders() ? properties.getTcBorders() : properties.addNewTcBorders();
        CTBorder bottom = borders.isSetBottom() ? borders.getBottom() : borders.addNewBottom();
        bottom.setVal(STBorder.SINGLE);
        bottom.setSz(BigInteger.valueOf(SEPARATOR_SIZE));
        bottom.setSpace(BigInteger.ZERO);
        bottom.setColor("000000");
    }

    // --- watermark ------------------------------------------------------------------------------------------

    /**
     * POI's VML watermark (default, first and even page headers), restyled: Times New Roman instead of Cambria
     * and a light red instead of black, so the text under it stays readable when printed.
     */
    private static void watermark(XWPFDocument docx, Watermark watermark, PageSetup page) {
        XWPFHeaderFooterPolicy policy = docx.getHeaderFooterPolicy() != null
                ? docx.getHeaderFooterPolicy()
                : docx.createHeaderFooterPolicy();
        policy.createWatermark(watermark.text());
        for (XWPFHeader header : new XWPFHeader[] {policy.getDefaultHeader(), policy.getFirstPageHeader(),
                policy.getEvenPageHeader()}) {
            if (header == null) {
                continue;
            }
            // POI writes coordsize="1600,21600", which clips the text path to its first letters
            for (XmlObject type : header._getHdrFtr().selectPath(VML + ".//v:shapetype")) {
                try (XmlCursor cursor = type.newCursor()) {
                    cursor.setAttributeText(new QName("coordsize"), "21600,21600");
                }
            }
            for (XmlObject shape : header._getHdrFtr().selectPath(VML + ".//v:shape")) {
                try (XmlCursor cursor = shape.newCursor()) {
                    cursor.setAttributeText(new QName("fillcolor"), WATERMARK_FILL);
                    cursor.setAttributeText(new QName("style"), watermarkStyle(watermark, page));
                }
            }
            for (XmlObject path : header._getHdrFtr().selectPath(VML + ".//v:textpath")) {
                try (XmlCursor cursor = path.newCursor()) {
                    cursor.setAttributeText(new QName("style"),
                            "font-family:\"" + Fonts.FAMILY + "\";font-size:1pt");
                }
            }
        }
    }

    /**
     * Diagonal text box in the middle of the page, sized to the text (about 0.7 of a square per letter) so the
     * letters keep their proportions instead of being stretched over POI's fixed box.
     */
    static String watermarkStyle(Watermark watermark, PageSetup page) {
        double maxWidthPt = page.contentWidthMm() / 25.4 * 72 * 0.9;
        double letterPt = 60;
        double width = Math.min(maxWidthPt, watermark.text().length() * letterPt * 0.7);
        double height = width / Math.max(1, watermark.text().length()) * 1.4;
        return String.format(Locale.ROOT, "position:absolute;margin-left:0;margin-top:0;width:%.1fpt;"
                + "height:%.1fpt;rotation:315;z-index:-251654144;mso-wrap-edited:f;mso-position-horizontal:center;"
                + "mso-position-horizontal-relative:margin;mso-position-vertical:center;"
                + "mso-position-vertical-relative:margin", width, height);
    }

    // --- text -----------------------------------------------------------------------------------------------

    private static XWPFParagraph paragraph(XWPFDocument docx, ParagraphAlignment alignment) {
        XWPFParagraph paragraph = docx.createParagraph();
        compact(paragraph);
        paragraph.setAlignment(alignment);
        return paragraph;
    }

    private static void gap(XWPFDocument docx) {
        XWPFParagraph paragraph = docx.createParagraph();
        compact(paragraph);
        paragraph.setSpacingAfter(BLOCK_GAP / 2);
    }

    private static void compact(XWPFParagraph paragraph) {
        paragraph.setSpacingBefore(0);
        paragraph.setSpacingAfter(0);
        paragraph.setSpacingBetween(1.0, LineSpacingRule.AUTO);
    }

    /** The text as runs with line breaks at {@code \n}. */
    private static void lines(XWPFParagraph paragraph, String text, int size, boolean bold, boolean italic,
                              String color) {
        String[] parts = text.split("\n", -1);
        for (int i = 0; i < parts.length; i++) {
            XWPFRun run = run(paragraph, parts[i], size, bold, italic, color);
            if (i < parts.length - 1) {
                run.addBreak();
            }
        }
    }

    /** A tab, then the text: the next tab stop of a signature line. */
    private static void tabbed(XWPFParagraph paragraph, String text) {
        XWPFRun run = paragraph.createRun();
        style(run, SIGNATURE_SIZE, false, false, null);
        run.addTab();
        run.setText(text);
    }

    private static XWPFRun run(XWPFParagraph paragraph, String text, int size, boolean bold, boolean italic,
                               String color) {
        XWPFRun run = paragraph.createRun();
        style(run, size, bold, italic, color);
        run.setText(text);
        return run;
    }

    private static void style(XWPFRun run, int size, boolean bold, boolean italic, String color) {
        run.setFontFamily(Fonts.FAMILY);
        run.setFontSize(size);
        run.setBold(bold);
        run.setItalic(italic);
        run.setLang(LANG);
        if (color != null) {
            run.setColor(color);
        }
    }

    private static ParagraphAlignment alignment(Align align) {
        return switch (align) {
            case LEFT -> ParagraphAlignment.LEFT;
            case CENTER -> ParagraphAlignment.CENTER;
            case RIGHT -> ParagraphAlignment.RIGHT;
            case JUSTIFY -> ParagraphAlignment.BOTH;
        };
    }
}
