package ua.vtc.rozklad.notification.documents;

import static org.assertj.core.api.Assertions.assertThat;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.math.BigInteger;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import org.apache.poi.xwpf.usermodel.ParagraphAlignment;
import org.apache.poi.xwpf.usermodel.XWPFDocument;
import org.apache.poi.xwpf.usermodel.XWPFParagraph;
import org.apache.poi.xwpf.usermodel.XWPFRun;
import org.apache.poi.xwpf.usermodel.XWPFTable;
import org.apache.poi.xwpf.usermodel.XWPFTableCell;
import org.apache.poi.xwpf.usermodel.XWPFTableRow;
import org.junit.jupiter.api.Test;
import org.openxmlformats.schemas.wordprocessingml.x2006.main.CTPageMar;
import org.openxmlformats.schemas.wordprocessingml.x2006.main.CTPageSz;
import org.openxmlformats.schemas.wordprocessingml.x2006.main.CTTabStop;
import org.openxmlformats.schemas.wordprocessingml.x2006.main.STTabJc;
import ua.vtc.rozklad.contracts.OrderKind;
import ua.vtc.rozklad.contracts.OrderRowType;
import ua.vtc.rozklad.contracts.OrderStatus;
import ua.vtc.rozklad.contracts.events.OrderPayload;
import ua.vtc.rozklad.notification.support.Order35;

/** DOCX of order №35 in the college layout (DOMAIN §8, seed/orders/order-035-2026-10-19.jpg). */
class OrderDocxRendererTest {

    private final OrderDocxRenderer renderer = new OrderDocxRenderer();

    @Test
    void order35HasTheCollegeHeaderOnA4Portrait() throws IOException {
        try (XWPFDocument document = render(Order35.payload())) {
            CTPageSz size = document.getDocument().getBody().getSectPr().getPgSz();
            assertThat(new BigInteger(size.getW().toString())).isEqualTo(BigInteger.valueOf(11906));
            assertThat(new BigInteger(size.getH().toString())).isEqualTo(BigInteger.valueOf(16838));

            List<XWPFParagraph> header = document.getParagraphs().subList(0, 4);
            assertThat(header).extracting(XWPFParagraph::getText).containsExactly(
                    "РОЗПОРЯДЖЕННЯ №35",
                    "По коледжу про деякі зміни в розкладі занять",
                    "На 19 жовтня 2026 рік",
                    "ПОНЕДІЛОК - ЗНАМЕННИК");
            assertThat(header).allSatisfy(paragraph -> {
                assertThat(paragraph.getAlignment()).isEqualTo(ParagraphAlignment.CENTER);
                assertThat(paragraph.getRuns()).allSatisfy(run -> {
                    assertThat(run.isBold()).isTrue();
                    assertThat(run.getFontFamily()).isEqualTo("Times New Roman");
                });
            });
            // «Р О З П О Р Я Д Ж Е Н Н Я» — розрідженими літерами, як у бланку коледжу; після останньої
            // літери розрядки немає, щоб перед «№35» не було подвійного проміжку і рядок стояв по центру
            List<XWPFRun> title = header.getFirst().getRuns();
            assertThat(title).extracting(XWPFRun::text).containsExactly("РОЗПОРЯДЖЕНН", "Я", " №35");
            assertThat(title.getFirst().getCharacterSpacing()).isEqualTo(80);
            assertThat(title.get(1).getCharacterSpacing()).isZero();
            assertThat(title.get(2).getCharacterSpacing()).isZero();
        }
    }

    @Test
    void tableHasMergedScheduleAndReplacementHeaders() throws IOException {
        try (XWPFDocument document = render(Order35.payload())) {
            XWPFTable table = document.getTables().getFirst();
            XWPFTableRow head = table.getRow(0);
            assertThat(cellTexts(head)).containsExactly("Група", "Пара", "За розкладом", "Причина заміни",
                    "По заміні", "Ауд.");
            assertThat(span(head.getCell(2))).isEqualTo(2);
            assertThat(span(head.getCell(4))).isEqualTo(2);
            assertThat(head.isRepeatHeader()).isTrue();
            assertThat(table.getCTTbl().getTblGrid().sizeOfGridColArray()).isEqualTo(8);
        }
    }

    @Test
    void everyRowTypeOfOrder35IsLaidOutLikeTheCollegeForm() throws IOException {
        try (XWPFDocument document = render(Order35.payload())) {
            XWPFTable table = document.getTables().getFirst();
            // 1 заголовок + 16 рядків змін + порожній + «ЗАМІНА АУДИТОРІЙ» + порожній
            assertThat(table.getNumberOfRows()).isEqualTo(1 + 16 + 3);

            XWPFTableRow block = table.getRow(1);
            assertThat(cellTexts(block)).containsExactly("1ТК1", "1-4", "ЗУ", "Ємельяненко", "", "", "", "204");

            XWPFTableRow additional = table.getRow(2);
            assertThat(cellTexts(additional)).containsExactly("1ОП2", "4", "ДОДАТКОВО", "", "БЖ", "Погосян", "403");
            assertThat(span(additional.getCell(2))).isEqualTo(2);

            XWPFTableRow cancellation = table.getRow(3);
            assertThat(cellTexts(cancellation))
                    .containsExactly("1ТК1", "1", "Ін. мова", "Крисак Л. (п.)", "Відп.", "Пари не буде", "");
            assertThat(span(cancellation.getCell(5))).isEqualTo(2);

            XWPFTableRow replacement = table.getRow(15);
            assertThat(cellTexts(replacement))
                    .containsExactly("4КІ1", "2", "СТП", "Кренцін", "Зв.зам.", "НДКС", "Непийвода", "6");

            XWPFTableRow section = table.getRow(18);
            assertThat(cellTexts(section)).containsExactly("ЗАМІНА АУДИТОРІЙ");
            assertThat(span(section.getCell(0))).isEqualTo(8);
        }
    }

    @Test
    void notesAreBoldAndTheSignatureEndsTheDocument() throws IOException {
        try (XWPFDocument document = render(Order35.payload())) {
            List<XWPFParagraph> paragraphs = document.getParagraphs();
            List<String> texts = paragraphs.stream().map(XWPFParagraph::getText).toList();
            assertThat(texts).containsSubsequence(Order35.NOTES);
            paragraphs.stream().filter(paragraph -> Order35.NOTES.contains(paragraph.getText()))
                    .flatMap(paragraph -> paragraph.getRuns().stream())
                    .forEach(run -> assertThat(run.isBold()).isTrue());
            XWPFParagraph signature = paragraphs.getLast();
            assertThat(signature.getText()).isEqualTo("Заступник директора з НР\tМикола ПОЛІЩУК");
            assertThat(signature.getRuns()).allMatch(XWPFRun::isBold);
        }
    }

    @Test
    void periodKindNotesFromCoreArePrintedVerbatimInTheirOrder() throws IOException {
        // примітки періодів (НС з аудиторією, канікули, форма навчання) core кладе в notes готовим текстом
        List<String> notes = List.of(
                "4КІ1 – Основи національного спротиву з 16.11.26р. по 27.11.26 р., ауд. 401",
                "Усі групи: зимові канікули з 28.12.26р. по 30.12.26 р.",
                "Групи 4КІ1, 4КІ2, 4КІ3 з 01.09.26р. по 31.10.26 навчаються – дистанційно.");
        OrderPayload base = Order35.payload();
        OrderPayload order = new OrderPayload(base.id(), base.number(), base.date(), base.kind(), base.parentId(),
                base.status(), base.title(), base.weekdayLabel(), base.parityLabel(), base.items(), base.roomChanges(),
                notes, base.signatoryPosition(), base.signatoryName(), base.semesterName(), base.affectedGroups(),
                base.affectedTeachers());
        try (XWPFDocument document = render(order)) {
            List<XWPFParagraph> paragraphs = document.getParagraphs();
            assertThat(paragraphs).extracting(XWPFParagraph::getText).containsSubsequence(notes);
            paragraphs.stream().filter(paragraph -> notes.contains(paragraph.getText()))
                    .flatMap(paragraph -> paragraph.getRuns().stream())
                    .forEach(run -> assertThat(run.isBold()).isTrue());
        }
    }

    @Test
    void subgroupsArePrintedOneUnderAnotherAndRoomChangesGetTheirSection() throws IOException {
        OrderPayload order = withRows(
                List.of(Order35.row("1Ф", "4", OrderRowType.REPLACEMENT, "Ін.мова", "Харченко О./Михальчук",
                        "Зв.зам.", "Інформ.", "Овчар Ін./Овчар Ів.", "304/309", null)),
                List.of(Order35.row("1РТ1", "1", OrderRowType.ROOM_CHANGE, null, null, null, null, null, "401",
                        null)));
        try (XWPFDocument document = render(order)) {
            XWPFTable table = document.getTables().getFirst();
            XWPFTableCell teachers = table.getRow(1).getCell(3);
            assertThat(teachers.getParagraphs().getFirst().getRuns()).extracting(run -> run.getText(0))
                    .containsExactly("Харченко О.", "Михальчук");
            assertThat(teachers.getText()).isEqualTo("Харченко О.\nМихальчук");
            assertThat(table.getRow(1).getCell(7).getParagraphs().getFirst().getRuns()).extracting(run -> run.getText(0))
                    .containsExactly("304", "309");
            assertThat(cellTexts(table.getRow(3))).containsExactly("ЗАМІНА АУДИТОРІЙ");
            assertThat(cellTexts(table.getRow(4))).containsExactly("1РТ1", "1", "", "", "", "", "", "401");
            assertThat(table.getNumberOfRows()).isEqualTo(5);
        }
    }

    @Test
    void asScheduledAndFinishedRowsUseTheirWording() throws IOException {
        OrderPayload order = withRows(List.of(
                Order35.row("1ОБ", "4", OrderRowType.AS_SCHEDULED, null, null, null, null, null, null, null),
                Order35.row("2КІ1", "6", OrderRowType.FINISHED, "Іст.Укр.", "Романюк", null, null, null, null, null)),
                List.of());
        try (XWPFDocument document = render(order)) {
            XWPFTable table = document.getTables().getFirst();
            assertThat(cellTexts(table.getRow(1))).containsExactly("1ОБ", "4", "За розкладом", "", "", "", "");
            assertThat(cellTexts(table.getRow(2)))
                    .containsExactly("2КІ1", "6", "Іст.Укр.", "Романюк", "Вичит.", "", "", "");
        }
    }

    @Test
    void mergedSubgroupsSpanTheReplacementColumns() throws IOException {
        OrderPayload order = withRows(List.of(Order35.row("1КІ2", "2", OrderRowType.MERGE_SUBGROUPS, "Ін.мова",
                "Крисак Л. (п.)", "Відп.", "Ін.мова", "Можаровська", "12", null)), List.of());
        try (XWPFDocument document = render(order)) {
            XWPFTable table = document.getTables().getFirst();
            assertThat(cellTexts(table.getRow(1))).containsExactly("1КІ2", "2", "Ін.мова", "Крисак Л. (п.)", "Відп.",
                    "Об’єднання підгруп: Ін.мова (Можаровська) — обидві підгрупи", "12");
        }
    }

    @Test
    void amendmentNamesItsMainOrderAndDraftHasNoNumber() throws IOException {
        OrderPayload amendment = new OrderPayload(UUID.randomUUID(), 36, Order35.DATE, OrderKind.AMENDMENT,
                Order35.ORDER_ID, OrderStatus.PUBLISHED, null, null, "ЗНАМЕННИК", List.of(), List.of(), List.of(),
                null, null, null, List.of(), List.of());
        try (XWPFDocument document = new XWPFDocument(new ByteArrayInputStream(renderer.render(amendment, 35)))) {
            assertThat(document.getParagraphs()).extracting(XWPFParagraph::getText).startsWith(
                    "ДОПОВНЕННЯ №36", "до розпорядження №35", "По коледжу про деякі зміни в розкладі занять",
                    "На 19 жовтня 2026 рік", "ПОНЕДІЛОК - ЗНАМЕННИК");
        }
        try (XWPFDocument draft = render(Order35.payload(OrderStatus.DRAFT, null))) {
            assertThat(draft.getParagraphs().getFirst().getText()).isEqualTo("РОЗПОРЯДЖЕННЯ № ____");
        }
    }

    @Test
    void dateLineHasATwoDigitDayAndTheWordRik() throws IOException {
        OrderPayload base = Order35.payload();
        OrderPayload order = new OrderPayload(base.id(), base.number(), LocalDate.of(2026, 12, 4), base.kind(),
                base.parentId(), base.status(), base.title(), "П’ЯТНИЦЯ", "ЗНАМЕННИК", base.items(),
                base.roomChanges(), base.notes(), base.signatoryPosition(), base.signatoryName(),
                base.semesterName(), base.affectedGroups(), base.affectedTeachers());
        try (XWPFDocument document = render(order)) {
            assertThat(document.getParagraphs().get(2).getText()).isEqualTo("На 04 грудня 2026 рік");
            // одразу після рядка дня тижня йде таблиця, без порожнього абзацу-відступу
            assertThat(document.getParagraphs().get(3).getText()).isEqualTo("П’ЯТНИЦЯ - ЗНАМЕННИК");
            assertThat(document.getParagraphs().get(3).getSpacingAfter()).isEqualTo(120);
            assertThat(document.getParagraphs().get(4).getText()).isEqualTo(Order35.NOTES.getFirst());
        }
    }

    @Test
    void pageHasEqualMarginsAndTheTableFillsTheTextWidth() throws IOException {
        try (XWPFDocument document = render(Order35.payload())) {
            CTPageMar margins = document.getDocument().getBody().getSectPr().getPgMar();
            assertThat(List.of(margins.getLeft(), margins.getRight(), margins.getTop(), margins.getBottom()))
                    .extracting(value -> new BigInteger(value.toString()).intValue())
                    .containsOnly(850);
            var grid = document.getTables().getFirst().getCTTbl().getTblGrid();
            List<Integer> widths = grid.getGridColList().stream()
                    .map(column -> new BigInteger(column.getW().toString()).intValue()).toList();
            assertThat(widths).containsExactly(1000, 760, 1300, 1900, 1250, 1300, 1900, 795);
            assertThat(widths.stream().mapToInt(Integer::intValue).sum()).isLessThanOrEqualTo(11906 - 2 * 850);
            // «Пара» (≈ 501 twips) і «Ауд.» (≈ 410) жирним курсивом 11 pt + поля 2 × 108 не ламаються по літерах
            assertThat(widths.get(1)).isGreaterThanOrEqualTo(501 + 2 * 108);
            assertThat(widths.get(7)).isGreaterThanOrEqualTo(410 + 2 * 108);
        }
    }

    @Test
    void headerIsBoldItalicAndCentredWhileBodyCellsStartTopLeft() throws IOException {
        try (XWPFDocument document = render(Order35.payload())) {
            XWPFTable table = document.getTables().getFirst();
            XWPFTableRow head = table.getRow(0);
            assertThat(head.getHeight()).isEqualTo(640);
            assertThat(head.getTableCells()).allSatisfy(cell -> {
                assertThat(cell.getVerticalAlignment()).isEqualTo(XWPFTableCell.XWPFVertAlign.CENTER);
                XWPFParagraph paragraph = cell.getParagraphs().getFirst();
                assertThat(paragraph.getAlignment()).isEqualTo(ParagraphAlignment.CENTER);
                assertThat(paragraph.getRuns()).allSatisfy(run -> {
                    assertThat(run.isBold()).isTrue();
                    assertThat(run.isItalic()).isTrue();
                    assertThat(run.getFontSizeAsDouble()).isEqualTo(11.0);
                });
            });

            XWPFTableRow replacement = table.getRow(15);
            assertThat(replacement.getHeight()).isEqualTo(320);
            assertThat(replacement.getTableCells()).allSatisfy(cell -> {
                assertThat(cell.getVerticalAlignment()).isEqualTo(XWPFTableCell.XWPFVertAlign.TOP);
                XWPFParagraph paragraph = cell.getParagraphs().getFirst();
                assertThat(paragraph.getAlignment()).isEqualTo(ParagraphAlignment.LEFT);
                assertThat(paragraph.getRuns()).allSatisfy(run -> {
                    assertThat(run.isBold()).isFalse();
                    assertThat(run.isItalic()).isFalse();
                    assertThat(run.getFontSizeAsDouble()).isEqualTo(12.0);
                });
            });
        }
    }

    @Test
    void separatorRowKeepsEveryColumnLineAndTheSectionTitleIsCentred() throws IOException {
        try (XWPFDocument document = render(Order35.payload())) {
            XWPFTable table = document.getTables().getFirst();
            assertThat(table.getRow(17).getTableCells()).hasSize(8).allSatisfy(cell -> assertThat(span(cell)).isOne());
            XWPFTableCell section = table.getRow(18).getCell(0);
            assertThat(section.getVerticalAlignment()).isEqualTo(XWPFTableCell.XWPFVertAlign.CENTER);
            assertThat(section.getParagraphs().getFirst().getAlignment()).isEqualTo(ParagraphAlignment.CENTER);
            assertThat(section.getParagraphs().getFirst().getRuns()).allSatisfy(run -> {
                assertThat(run.isBold()).isFalse();
                assertThat(run.getCharacterSpacing()).isZero();
            });
        }
    }

    @Test
    void notesAreLargerThanTheTableAndTheNameStopsAtARightTab() throws IOException {
        try (XWPFDocument document = render(Order35.payload())) {
            List<XWPFParagraph> paragraphs = document.getParagraphs();
            XWPFParagraph note = paragraphs.stream()
                    .filter(paragraph -> paragraph.getText().equals(Order35.NOTES.getFirst())).findFirst().orElseThrow();
            assertThat(note.getIndentationLeft()).isEqualTo(850);
            assertThat(note.getIndentationRight()).isEqualTo(567);
            assertThat(note.getSpacingBefore()).isEqualTo(240);
            assertThat(note.getRuns()).allSatisfy(run -> assertThat(run.getFontSizeAsDouble()).isEqualTo(14.0));

            // підпис — окремий вужчий блок під примітками, як у №70: посада на 1,25 см правіше за примітки,
            // ім'я закінчується за 1,75 см від правого краю таблиці
            XWPFParagraph signature = paragraphs.getLast();
            assertThat(signature.getIndentationLeft()).isEqualTo(850 + 709);
            assertThat(signature.getSpacingBefore()).isEqualTo(320);
            CTTabStop stop = signature.getCTP().getPPr().getTabs().getTabArray(0);
            assertThat(stop.getVal()).isEqualTo(STTabJc.RIGHT);
            assertThat(new BigInteger(stop.getPos().toString()).intValue()).isEqualTo(10205 - 992);
            assertThat(signature.getRuns()).allSatisfy(run -> assertThat(run.getFontSizeAsDouble()).isEqualTo(13.0));
        }
    }

    @Test
    void withoutNotesTheSignatureKeepsTheWiderGapUnderTheTable() throws IOException {
        try (XWPFDocument document = render(withNotes(replacementRows(3), List.of()))) {
            XWPFParagraph signature = document.getParagraphs().getLast();
            assertThat(signature.getText()).isEqualTo("Заступник директора з НР\tМикола ПОЛІЩУК");
            assertThat(signature.getSpacingBefore()).isEqualTo(480);
        }
    }

    @Test
    void orderThatFitsTheAPageKeepsTheFullSizeTable() {
        // №35: 16 рядків + роздільник + «ЗАМІНА АУДИТОРІЙ» + порожній рядок, 5 приміток
        assertThat(OrderDocxRenderer.tableLines(Order35.payload())).isEqualTo(16 + 3);
        assertThat(OrderDocxRenderer.Density.of(Order35.payload())).isEqualTo(OrderDocxRenderer.Density.NORMAL);
        // 24 рядки з трьома примітками (як №70) ще вміщуються на сторінку кеглем 12
        assertThat(OrderDocxRenderer.Density.of(withNotes(replacementRows(24), Order35.NOTES.subList(0, 3))))
                .isEqualTo(OrderDocxRenderer.Density.NORMAL);
    }

    @Test
    void longOrdersGetADenserTableToStayOnOnePage() throws IOException {
        OrderPayload order = withNotes(replacementRows(33), List.of());
        assertThat(OrderDocxRenderer.tableLines(order)).isEqualTo(33 + 3);
        assertThat(OrderDocxRenderer.Density.of(order)).isEqualTo(OrderDocxRenderer.Density.COMPACT);
        // ті самі рядки, але з п'ятьма примітками під таблицею — ще щільніше
        assertThat(OrderDocxRenderer.Density.of(withNotes(replacementRows(33), Order35.NOTES)))
                .isEqualTo(OrderDocxRenderer.Density.DENSE);

        List<OrderPayload.Item> twoTeachers = new ArrayList<>();
        for (int i = 1; i <= 20; i++) {
            twoTeachers.add(Order35.row("3Ф" + i, "1", OrderRowType.REPLACEMENT, "Ін.мова", "Крисак Л./Харченко О.",
                    "Вичит.", "БОіЗуК", "Михальчишина", "412", null));
        }
        OrderPayload tall = withRows(twoTeachers, List.of());
        // два викладачі в клітинці — два рядки
        assertThat(OrderDocxRenderer.tableLines(tall)).isEqualTo(20 * 2 + 3);
        try (XWPFDocument document = render(tall)) {
            XWPFTableRow row = document.getTables().getFirst().getRow(1);
            assertThat(row.getHeight()).isEqualTo(280);
            assertThat(row.getCell(0).getParagraphs().getFirst().getRuns().getFirst().getFontSizeAsDouble())
                    .isEqualTo(10.0);
            // заголовок таблиці не дрібнішає
            assertThat(document.getTables().getFirst().getRow(0).getCell(0).getParagraphs().getFirst().getRuns()
                    .getFirst().getFontSizeAsDouble()).isEqualTo(11.0);
        }
    }

    @Test
    void notesAndSignatureShrinkTogetherWithADenseTable() throws IOException {
        // 33 рядки й п'ять приміток — таблиця 10 pt; примітки 12 pt, підпис 11 pt (так у щільному №105 коледжу)
        OrderPayload order = withNotes(replacementRows(33), Order35.NOTES);
        assertThat(OrderDocxRenderer.Density.of(order)).isEqualTo(OrderDocxRenderer.Density.DENSE);
        try (XWPFDocument document = render(order)) {
            List<XWPFParagraph> paragraphs = document.getParagraphs();
            paragraphs.stream().filter(paragraph -> Order35.NOTES.contains(paragraph.getText()))
                    .flatMap(paragraph -> paragraph.getRuns().stream())
                    .forEach(run -> assertThat(run.getFontSizeAsDouble()).isEqualTo(12.0));
            assertThat(paragraphs.getLast().getRuns())
                    .allSatisfy(run -> assertThat(run.getFontSizeAsDouble()).isEqualTo(11.0));
        }
        assertThat(OrderDocxRenderer.Density.values()).extracting(OrderDocxRenderer.Density::notesFontSize)
                .containsExactly(14, 13, 12);
        assertThat(OrderDocxRenderer.Density.values()).extracting(OrderDocxRenderer.Density::signatureFontSize)
                .containsExactly(13, 12, 11);
    }

    @Test
    void writesOrder35ForVisualComparison() throws IOException {
        Path output = Path.of("target", "test-output", "order-035-2026-10-19.docx");
        Files.createDirectories(output.getParent());
        Files.write(output, renderer.render(Order35.payload(), null));
        assertThat(output).isNotEmptyFile();
    }

    /** {@code lessonTeacher} only finds the teacher the row concerns: the college form prints no teacher there. */
    @Test
    void theTeacherOfARoomChangeIsNeverPrinted() throws IOException {
        OrderPayload.Item room = new OrderPayload.Item(UUID.randomUUID(), "1РТ1", "1", OrderRowType.ROOM_CHANGE, null,
                null, null, null, null, "401", null, "Ганза");
        XWPFDocument document = render(withRows(List.of(), List.of(room)));
        assertThat(document.getTables().getFirst().getText()).contains("1РТ1", "401").doesNotContain("Ганза");
        assertThat(document.getParagraphs()).noneMatch(paragraph -> paragraph.getText().contains("Ганза"));
    }

    private XWPFDocument render(OrderPayload order) throws IOException {
        return new XWPFDocument(new ByteArrayInputStream(renderer.render(order, null)));
    }

    private static OrderPayload withRows(List<OrderPayload.Item> items, List<OrderPayload.Item> roomChanges) {
        OrderPayload base = Order35.payload();
        return new OrderPayload(base.id(), base.number(), base.date(), base.kind(), base.parentId(), base.status(),
                base.title(), base.weekdayLabel(), base.parityLabel(), items, roomChanges, List.of(),
                base.signatoryPosition(), base.signatoryName(), base.semesterName(), base.affectedGroups(),
                base.affectedTeachers());
    }

    private static OrderPayload withNotes(List<OrderPayload.Item> items, List<String> notes) {
        OrderPayload base = withRows(items, List.of());
        return new OrderPayload(base.id(), base.number(), base.date(), base.kind(), base.parentId(), base.status(),
                base.title(), base.weekdayLabel(), base.parityLabel(), base.items(), base.roomChanges(), notes,
                base.signatoryPosition(), base.signatoryName(), base.semesterName(), base.affectedGroups(),
                base.affectedTeachers());
    }

    private static List<OrderPayload.Item> replacementRows(int count) {
        List<OrderPayload.Item> items = new ArrayList<>();
        for (int i = 1; i <= count; i++) {
            items.add(Order35.row("2ЕА" + i, "6", OrderRowType.REPLACEMENT, "ТОЕ", "Ганза", "Зв.зам.", "Іст.Укр.",
                    "Левкович", "308", null));
        }
        return items;
    }

    private static List<String> cellTexts(XWPFTableRow row) {
        return row.getTableCells().stream().map(cell -> cell.getText().replace("\n", "/")).toList();
    }

    private static int span(XWPFTableCell cell) {
        var properties = cell.getCTTc().getTcPr();
        return properties != null && properties.isSetGridSpan() ? properties.getGridSpan().getVal().intValue() : 1;
    }
}
