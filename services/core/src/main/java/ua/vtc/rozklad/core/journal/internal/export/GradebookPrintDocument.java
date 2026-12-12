package ua.vtc.rozklad.core.journal.internal.export;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import ua.vtc.rozklad.core.journal.internal.export.GradebookSheet.Fact;
import ua.vtc.rozklad.core.journal.internal.export.GradebookSheet.LegendLine;
import ua.vtc.rozklad.core.journal.internal.export.GradebookSheet.SheetCell;
import ua.vtc.rozklad.core.journal.internal.export.GradebookSheet.SheetColumn;
import ua.vtc.rozklad.core.journal.internal.export.GradebookSheet.SheetRow;
import ua.vtc.rozklad.core.journal.internal.export.GradebookSheet.TopicLine;
import ua.vtc.rozklad.officedocs.Cell;
import ua.vtc.rozklad.officedocs.Column;
import ua.vtc.rozklad.officedocs.DocxReportWriter;
import ua.vtc.rozklad.officedocs.Fill;
import ua.vtc.rozklad.officedocs.KeyValueHeader;
import ua.vtc.rozklad.officedocs.LegendEntry;
import ua.vtc.rozklad.officedocs.PageSetup;
import ua.vtc.rozklad.officedocs.Paragraph;
import ua.vtc.rozklad.officedocs.ReportDocument;
import ua.vtc.rozklad.officedocs.ReportWriter;
import ua.vtc.rozklad.officedocs.Row;
import ua.vtc.rozklad.officedocs.RowStyle;
import ua.vtc.rozklad.officedocs.Signatures;
import ua.vtc.rozklad.officedocs.Table;
import ua.vtc.rozklad.officedocs.Title;

/**
 * The archival print of one gradebook (J-07) as an office-docs {@link ReportDocument}: A4 landscape, the header
 * facts, the grid split into pages of at most {@value #COLUMNS_PER_PAGE} columns (the number and the name repeat on
 * each), the list of pairs with their topics, the legend and the teachers' signature lines. DOCX is written in
 * core; the PDF is this DOCX converted by notification (DEC-11), because {@code journal} must not use
 * {@code reports}.
 */
public final class GradebookPrintDocument {

    public static final String MEDIA_TYPE = DocxReportWriter.MEDIA_TYPE;
    /** Grid columns on one landscape page: 11 mm each next to the number and the name. */
    static final int COLUMNS_PER_PAGE = 18;
    static final String TITLE = "ЖУРНАЛ ОБЛІКУ НАВЧАЛЬНИХ ЗАНЯТЬ";
    static final String TOPICS = "Зміст проведених занять";
    private static final double NUMBER_MM = 8;
    private static final double NAME_MM = 52;
    private static final int FONT = 8;

    private static final ReportWriter DOCX = new DocxReportWriter();

    private GradebookPrintDocument() {
    }

    /** The DOCX bytes of the gradebook's print. */
    public static byte[] docx(GradebookSheet sheet) {
        return DOCX.toBytes(document(sheet));
    }

    /** The format-neutral print of the gradebook. */
    static ReportDocument document(GradebookSheet sheet) {
        PageSetup page = PageSetup.a4Landscape();
        ReportDocument.Builder builder = ReportDocument.builder(sheet.title()).page(page);
        builder.section("Журнал");
        Map<String, String> facts = new LinkedHashMap<>();
        for (Fact fact : sheet.facts()) {
            facts.put(fact.label(), fact.value());
        }
        builder.title(Title.of(TITLE, factValue(sheet, "Дисципліна")));
        builder.keyValues(KeyValueHeader.of(facts));

        List<SheetColumn> columns = sheet.columns();
        double gridMm = page.contentWidthMm() - NUMBER_MM - NAME_MM;
        int pages = Math.max(1, (columns.size() + COLUMNS_PER_PAGE - 1) / COLUMNS_PER_PAGE);
        for (int p = 0; p < pages; p++) {
            int from = p * COLUMNS_PER_PAGE;
            int to = Math.min(columns.size(), from + COLUMNS_PER_PAGE);
            if (p > 0) {
                builder.pageBreak();
            }
            if (pages > 1) {
                builder.paragraph(Paragraph.note("Стовпці %d–%d з %d".formatted(from + 1, to, columns.size())));
            }
            builder.table(grid(sheet, from, to, gridMm / COLUMNS_PER_PAGE));
        }

        if (!sheet.topics().isEmpty()) {
            builder.section(TOPICS);
            builder.title(Title.of(TOPICS, sheet.title()));
            builder.table(topics(sheet.topics(), page.contentWidthMm()));
        }
        List<String> teachers = sheet.teachers().isEmpty() ? List.of("") : sheet.teachers();
        List<Signatures.Signatory> signatories = new ArrayList<>();
        teachers.forEach(teacher -> signatories.add(new Signatures.Signatory("Викладач", teacher)));
        builder.signatures(new Signatures(signatories));
        for (LegendLine line : sheet.legend()) {
            builder.legend(new LegendEntry(line.symbol(), line.meaning(),
                    line.fill() == null ? null : new Fill(line.fill())));
        }
        return builder.build();
    }

    private static Table grid(GradebookSheet sheet, int from, int to, double columnMm) {
        Table.Builder table = Table.builder()
                .fontSize(FONT)
                .frozenColumns(2)
                .column(Column.number("№", NUMBER_MM))
                .column(Column.text("Студент", NAME_MM));
        for (int c = from; c < to; c++) {
            table.column(Column.number(sheet.columns().get(c).caption(), columnMm));
        }
        for (SheetRow student : sheet.rows()) {
            List<Cell> cells = new ArrayList<>(to - from + 2);
            cells.add(Cell.of(student.number()));
            cells.add(Cell.of(student.name()));
            for (int c = from; c < to; c++) {
                cells.add(cell(student.cells().get(c)));
            }
            table.row(new Row(cells, student.inactive() ? RowStyle.MUTED : RowStyle.NORMAL));
        }
        return table.build();
    }

    private static Cell cell(SheetCell value) {
        Object shown = value.value();
        if (shown instanceof java.math.BigDecimal number && value.decimals() != null) {
            shown = number.setScale(value.decimals(), java.math.RoundingMode.HALF_UP);
        }
        Cell cell = Cell.of(shown);
        return value.fill() == null ? cell : cell.withFill(new Fill(value.fill()));
    }

    private static Table topics(List<TopicLine> lines, double widthMm) {
        double fixed = 22 + 14 + 26 + 34;
        Table.Builder table = Table.builder()
                .fontSize(10)
                .column(Column.date("Дата", 22))
                .column(Column.number("Пара", 14))
                .column(Column.text("Вид", 26))
                .column(Column.text("Тема", widthMm - fixed))
                .column(Column.text("Викладач", 34));
        for (TopicLine line : lines) {
            table.row(line.date(), line.pair(), line.kind(), line.topic(), line.teacher());
        }
        return table.build();
    }

    private static String factValue(GradebookSheet sheet, String label) {
        return sheet.facts().stream().filter(fact -> fact.label().equals(label)).map(Fact::value).findFirst()
                .orElse(sheet.title());
    }
}
