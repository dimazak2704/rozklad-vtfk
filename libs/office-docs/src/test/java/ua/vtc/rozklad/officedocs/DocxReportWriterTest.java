package ua.vtc.rozklad.officedocs;

import static org.assertj.core.api.Assertions.assertThat;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.math.BigInteger;
import java.util.List;
import java.util.stream.Collectors;
import org.apache.poi.xwpf.usermodel.IBodyElement;
import org.apache.poi.xwpf.usermodel.ParagraphAlignment;
import org.apache.poi.xwpf.usermodel.XWPFDocument;
import org.apache.poi.xwpf.usermodel.XWPFHeader;
import org.apache.poi.xwpf.usermodel.XWPFParagraph;
import org.apache.poi.xwpf.usermodel.XWPFRun;
import org.apache.poi.xwpf.usermodel.XWPFTable;
import org.apache.poi.xwpf.usermodel.XWPFTableCell;
import org.apache.poi.xwpf.usermodel.XWPFTableRow;
import org.junit.jupiter.api.Test;
import org.openxmlformats.schemas.wordprocessingml.x2006.main.CTPageSz;
import org.openxmlformats.schemas.wordprocessingml.x2006.main.CTTcPr;
import org.openxmlformats.schemas.wordprocessingml.x2006.main.STMerge;
import org.openxmlformats.schemas.wordprocessingml.x2006.main.STPageOrientation;

class DocxReportWriterTest {

    private final DocxReportWriter writer = new DocxReportWriter();

    @Test
    void describesItsFormat() {
        assertThat(writer.extension()).isEqualTo("docx");
        assertThat(writer.mediaType()).isEqualTo(DocxReportWriter.MEDIA_TYPE);
    }

    @Test
    void landscapePageWithMarginsAndMetadata() throws IOException {
        try (XWPFDocument docx = reopen(Samples.ratingList(20))) {
            CTPageSz size = docx.getDocument().getBody().getSectPr().getPgSz();
            assertThat(size.getOrient()).isEqualTo(STPageOrientation.LANDSCAPE);
            assertThat(((BigInteger) size.getW()).intValue()).isEqualTo(DocxReportWriter.twips(297));
            assertThat(((BigInteger) size.getH()).intValue()).isEqualTo(DocxReportWriter.twips(210));
            assertThat(((BigInteger) docx.getDocument().getBody().getSectPr().getPgMar().getLeft()).intValue())
                    .isEqualTo(DocxReportWriter.twips(20));
            assertThat(docx.getProperties().getCoreProperties().getTitle()).isEqualTo("Рейтинговий список 4КІ1");
        }
    }

    @Test
    void portraitIsTheDefault() throws IOException {
        try (XWPFDocument docx = reopen(ReportDocument.builder("Список").paragraph("Текст").build())) {
            assertThat(docx.getDocument().getBody().getSectPr().getPgSz().getOrient())
                    .isEqualTo(STPageOrientation.PORTRAIT);
        }
    }

    @Test
    void titleHeaderAndParagraphsKeepCyrillicAndTimesNewRoman() throws IOException {
        try (XWPFDocument docx = reopen(Samples.ratingList(20))) {
            List<XWPFParagraph> paragraphs = docx.getParagraphs();
            XWPFParagraph title = paragraphs.getFirst();
            assertThat(title.getText()).isEqualTo("РЕЙТИНГОВИЙ СПИСОК");
            assertThat(title.getAlignment()).isEqualTo(ParagraphAlignment.CENTER);
            assertThat(title.getRuns().getFirst().isBold()).isTrue();
            assertThat(title.getRuns().getFirst().getFontSizeAsDouble()).isEqualTo(14.0);
            String text = paragraphs.stream().map(XWPFParagraph::getText).collect(Collectors.joining("\n"));
            assertThat(text).contains("студентів групи 4КІ1", "Група: 4КІ1", "Семестр: 1 семестр 2026/2027 н. р.",
                    "Примітка: бали округлено до тисячних.", "Заступник директора", "Н. Коваленко",
                    DocxReportWriter.LEGEND_TITLE);

            assertThat(allRuns(docx)).isNotEmpty().allSatisfy(run -> assertThat(run.getFontFamily())
                    .isEqualTo("Times New Roman"));
        }
    }

    @Test
    void tableGridWidthsGroupedHeadersAndRepeatedHeaderRows() throws IOException {
        try (XWPFDocument docx = reopen(Samples.ratingList(20))) {
            XWPFTable table = docx.getTables().getFirst();
            List<Integer> grid = table.getCTTbl().getTblGrid().getGridColList().stream()
                    .map(column -> ((BigInteger) column.getW()).intValue()).toList();
            assertThat(grid).containsExactly(DocxReportWriter.twips(10), DocxReportWriter.twips(60),
                    DocxReportWriter.twips(22), DocxReportWriter.twips(22), DocxReportWriter.twips(25),
                    DocxReportWriter.twips(25));

            XWPFTableRow top = table.getRow(0);
            XWPFTableRow bottom = table.getRow(1);
            assertThat(top.isRepeatHeader()).isTrue();
            assertThat(bottom.isRepeatHeader()).isTrue();
            // № and name merged vertically, «Успішність» spans two columns
            assertThat(top.getTableCells()).extracting(XWPFTableCell::getText)
                    .containsExactly("№", "Прізвище, ім'я", "Успішність", "Рейтинговий бал", "Дата");
            assertThat(vMerge(top.getCell(0))).isEqualTo(STMerge.RESTART);
            assertThat(vMerge(bottom.getCell(0))).isEqualTo(STMerge.CONTINUE);
            assertThat(gridSpan(top.getCell(2))).isEqualTo(2);
            assertThat(bottom.getTableCells()).extracting(XWPFTableCell::getText)
                    .containsExactly("", "", "Середній бал", "Додаткові бали", "", "");
            assertThat(top.getCell(0).getColor()).isEqualTo(Fill.LIGHT_GREY.rgb());
        }
    }

    @Test
    void rowsCarryFormattedValuesFillsSeparatorsAndSections() throws IOException {
        try (XWPFDocument docx = reopen(Samples.ratingList(20))) {
            XWPFTable table = docx.getTables().getFirst();
            XWPFTableRow first = table.getRow(2);
            assertThat(first.getTableCells()).extracting(XWPFTableCell::getText)
                    .containsExactly("1", Samples.student(1), "4,49", "0,5", "89,750", "20.01.2027");
            assertThat(first.getCell(1).getColor()).isEqualTo(Fill.GREEN.rgb());
            assertThat(first.getCell(0).getParagraphs().getFirst().getAlignment()).isEqualTo(ParagraphAlignment.CENTER);

            assertThat(bottomBorderSize(table.getRow(2 + 3).getCell(0))).isEqualTo(DocxReportWriter.SEPARATOR_SIZE);
            assertThat(bottomBorderSize(table.getRow(2 + 16).getCell(5))).isEqualTo(DocxReportWriter.SEPARATOR_SIZE);
            assertThat(bottomBorderSize(table.getRow(2 + 4).getCell(0))).isZero();

            XWPFTableRow section = table.getRow(2 + 20);
            assertThat(section.getTableCells()).singleElement().satisfies(cell -> {
                assertThat(cell.getText()).isEqualTo("Не допущені до рейтингу");
                assertThat(gridSpan(cell)).isEqualTo(6);
                assertThat(cell.getColor()).isEqualTo(Fill.GREY.rgb());
            });
            XWPFTableRow muted = table.getRow(2 + 21);
            XWPFRun mutedRun = muted.getCell(1).getParagraphs().getFirst().getRuns().getFirst();
            assertThat(mutedRun.isItalic()).isTrue();
            assertThat(mutedRun.getColor()).isEqualTo(Fonts.MUTED_COLOR);
            assertThat(muted.getCell(2).getText()).isEmpty();
        }
    }

    @Test
    void tooWideTablesAreScaledToThePage() throws IOException {
        Table wide = Table.builder().column(Column.text("А", 150)).column(Column.text("Б", 150)).row("1", "2").build();
        int content = DocxReportWriter.twips(PageSetup.a4Portrait().contentWidthMm());
        assertThat(DocxReportWriter.gridWidths(wide, content)).containsExactly(content / 2, content / 2);
        try (XWPFDocument docx = reopen(ReportDocument.builder("Широка").table(wide).build())) {
            int total = docx.getTables().getFirst().getCTTbl().getTblGrid().getGridColList().stream()
                    .mapToInt(column -> ((BigInteger) column.getW()).intValue()).sum();
            assertThat(total).isLessThanOrEqualTo(content);
        }
    }

    @Test
    void watermarkIsWrittenIntoThePageHeaders() throws IOException {
        try (XWPFDocument docx = reopen(Samples.ratingList(5))) {
            List<XWPFHeader> headers = docx.getHeaderList();
            assertThat(headers).isNotEmpty();
            assertThat(headers).allSatisfy(header -> {
                String xml = header._getHdrFtr().xmlText();
                assertThat(xml).contains("ЧЕРНЕТКА", "Times New Roman", DocxReportWriter.WATERMARK_FILL);
            });
        }
    }

    @Test
    void noWatermarkMeansNoHeaders() throws IOException {
        try (XWPFDocument docx = reopen(ReportDocument.builder("Список").paragraph("Текст").build())) {
            assertThat(docx.getHeaderList()).isEmpty();
        }
    }

    @Test
    void sectionsAndPageBreaksStartNewPages() throws IOException {
        ReportDocument document = ReportDocument.builder("Журнал")
                .section("Математика").paragraph("Перша")
                .pageBreak().paragraph("Друга")
                .section("Фізика").paragraph("Третя")
                .build();
        try (XWPFDocument docx = reopen(document)) {
            long breaks = docx.getParagraphs().stream().filter(XWPFParagraph::isPageBreak).count();
            assertThat(breaks).isEqualTo(2);
            assertThat(docx.getParagraphs()).extracting(XWPFParagraph::getText).contains("Перша", "Друга", "Третя");
        }
    }

    @Test
    void multilineTextBecomesLineBreaksAndControlCharactersAreDropped() throws IOException {
        ReportDocument document = ReportDocument.builder("Нотатка")
                .paragraph(Paragraph.bold("Перший рядок\nДругий\u0007 рядок"))
                .build();
        try (XWPFDocument docx = reopen(document)) {
            XWPFParagraph paragraph = docx.getParagraphs().getFirst();
            assertThat(paragraph.getText()).isEqualTo("Перший рядок\nДругий рядок");
            assertThat(paragraph.getRuns()).hasSize(2);
        }
    }

    @Test
    void consecutiveTablesStaySeparateAndLegendIsATable() throws IOException {
        Table table = Table.builder().column(Column.text("А", 40)).row("1").build();
        ReportDocument document = ReportDocument.builder("Дві таблиці").table(table).table(table)
                .legend(LegendEntry.symbol("н", "відсутність")).build();
        try (XWPFDocument docx = reopen(document)) {
            assertThat(docx.getTables()).hasSize(3);
            List<IBodyElement> body = docx.getBodyElements();
            for (int i = 1; i < body.size(); i++) {
                assertThat(body.get(i) instanceof XWPFTable && body.get(i - 1) instanceof XWPFTable).isFalse();
            }
            XWPFTable legend = docx.getTables().get(2);
            assertThat(legend.getRow(0).getTableCells()).extracting(XWPFTableCell::getText)
                    .containsExactly(Legends.SYMBOL_HEADER, Legends.MEANING_HEADER);
            assertThat(legend.getRow(1).getTableCells()).extracting(XWPFTableCell::getText)
                    .containsExactly("н", "відсутність");
        }
    }

    @Test
    void signaturesUseTabStopsAndKeepBlankNames() throws IOException {
        ReportDocument document = ReportDocument.builder("Підписи")
                .signatures(new Signatures(List.of(new Signatures.Signatory("Куратор групи", "О. Петренко"),
                        new Signatures.Signatory("Завідувач відділення", null))))
                .build();
        try (XWPFDocument docx = reopen(document)) {
            List<XWPFParagraph> lines = docx.getParagraphs();
            assertThat(lines.get(0).getText()).isEqualTo("Куратор групи\t" + Signatures.LINE + "\tО. Петренко");
            assertThat(lines.get(1).getText()).isEqualTo("Завідувач відділення\t" + Signatures.LINE);
            assertThat(lines.get(0).getCTP().getPPr().getTabs().sizeOfTabArray()).isEqualTo(2);
        }
    }

    private XWPFDocument reopen(ReportDocument document) throws IOException {
        return new XWPFDocument(new ByteArrayInputStream(writer.toBytes(document)));
    }

    private static List<XWPFRun> allRuns(XWPFDocument docx) {
        List<XWPFRun> runs = new java.util.ArrayList<>();
        docx.getParagraphs().forEach(paragraph -> runs.addAll(paragraph.getRuns()));
        for (XWPFTable table : docx.getTables()) {
            for (XWPFTableRow row : table.getRows()) {
                for (XWPFTableCell cell : row.getTableCells()) {
                    cell.getParagraphs().forEach(paragraph -> runs.addAll(paragraph.getRuns()));
                }
            }
        }
        return runs;
    }

    private static Object vMerge(XWPFTableCell cell) {
        CTTcPr properties = cell.getCTTc().getTcPr();
        if (!properties.isSetVMerge()) {
            return null;
        }
        return properties.getVMerge().isSetVal() ? properties.getVMerge().getVal() : STMerge.CONTINUE;
    }

    private static int gridSpan(XWPFTableCell cell) {
        CTTcPr properties = cell.getCTTc().getTcPr();
        return properties.isSetGridSpan() ? properties.getGridSpan().getVal().intValue() : 1;
    }

    private static int bottomBorderSize(XWPFTableCell cell) {
        CTTcPr properties = cell.getCTTc().getTcPr();
        if (!properties.isSetTcBorders() || !properties.getTcBorders().isSetBottom()) {
            return 0;
        }
        return properties.getTcBorders().getBottom().getSz().intValue();
    }
}
