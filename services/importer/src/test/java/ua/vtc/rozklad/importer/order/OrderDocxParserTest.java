package ua.vtc.rozklad.importer.order;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.assertj.core.api.Assertions.tuple;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.math.BigInteger;
import java.time.LocalDate;
import org.apache.poi.xwpf.usermodel.XWPFDocument;
import org.apache.poi.xwpf.usermodel.XWPFTable;
import org.apache.poi.xwpf.usermodel.XWPFTableCell;
import org.apache.poi.xwpf.usermodel.XWPFTableRow;
import org.junit.jupiter.api.Test;
import ua.vtc.rozklad.contracts.OrderKind;
import ua.vtc.rozklad.contracts.OrderRowType;
import ua.vtc.rozklad.importer.job.ImportParseException;
import ua.vtc.rozklad.importer.order.OrderDraft.Row;
import ua.vtc.rozklad.importer.order.OrderDraft.Section;
import ua.vtc.rozklad.importer.report.Issues;

/** A DOCX built like the college order (DOMAIN §8, rows of order №35/№105 photos). */
class OrderDocxParserTest {

    private final OrderDocxParser parser = new OrderDocxParser();

    @Test
    void readsHeaderRowsOfAllTypesRoomChangesNotesAndSignature() throws IOException {
        OrderDraft draft = parser.parse(collegeOrder("Р О З П О Р Я Д Ж Е Н Н Я  №35"), new Issues());

        assertThat(draft.number()).isEqualTo(35);
        assertThat(draft.kind()).isEqualTo(OrderKind.ORDER);
        assertThat(draft.date()).isEqualTo(LocalDate.of(2026, 10, 19));
        assertThat(draft.weekdayLabel()).isEqualTo("ПОНЕДІЛОК");
        assertThat(draft.parityLabel()).isEqualTo("ЗНАМЕННИК");
        assertThat(draft.source()).isEqualTo(OrderDraft.Source.DOCX);
        assertThat(draft.rows()).extracting(Row::groupCode, Row::pairLabel, Row::rowType)
                .containsExactly(
                        tuple("1ТК1", "1-4", OrderRowType.BLOCK),
                        tuple("1ОП2", "4", OrderRowType.ADDITIONAL),
                        tuple("1ТК1", "1", OrderRowType.CANCELLATION),
                        tuple("4КІ1", "2", OrderRowType.REPLACEMENT),
                        tuple("1Ф", "4", OrderRowType.REPLACEMENT),
                        tuple("2ОД", "6", OrderRowType.FINISHED),
                        tuple("1ОБ", "4", OrderRowType.AS_SCHEDULED),
                        tuple("1РТ1", "1", OrderRowType.ROOM_CHANGE));
        Row block = draft.rows().get(0);
        assertThat(block.fromDiscipline()).isEqualTo("ЗУ");
        assertThat(block.fromTeacher()).isEqualTo("Ємельяненко");
        assertThat(block.roomText()).isEqualTo("204");
        Row additional = draft.rows().get(1);
        assertThat(additional.fromDiscipline()).isNull();
        assertThat(additional.toDiscipline()).isEqualTo("БЖ");
        assertThat(additional.toTeacher()).isEqualTo("Погосян");
        Row cancellation = draft.rows().get(2);
        assertThat(cancellation.fromTeacher()).isEqualTo("Крисак Л. (п.)");
        assertThat(cancellation.reasonText()).isEqualTo("Відп.");
        assertThat(cancellation.toDiscipline()).isNull();
        Row replacement = draft.rows().get(3);
        assertThat(replacement).extracting(Row::fromDiscipline, Row::fromTeacher, Row::reasonText, Row::toDiscipline,
                Row::toTeacher, Row::roomText).containsExactly("СТП", "Кренцін", "Зв.зам.", "НДКС", "Непийвода", "6");
        Row subgroups = draft.rows().get(4);
        assertThat(subgroups.fromTeacher()).isEqualTo("Харченко О. / Михальчук");
        assertThat(subgroups.toTeacher()).isEqualTo("Овчар Ін. / Овчар Ів.");
        assertThat(subgroups.roomText()).isEqualTo("304 / 309");
        Row roomChange = draft.rows().get(7);
        assertThat(roomChange.section()).isEqualTo(Section.ROOM_CHANGES);
        assertThat(roomChange.roomText()).isEqualTo("401");
        assertThat(draft.notes()).containsExactly("2КІ3 – Електрорадіомонтажна практика з 19.10.26р. по 30.10.26 р.",
                "Групи 4КІ з 01.09.26р. по 31.10.26 навчаються – дистанційно.");
        assertThat(draft.signatoryPosition()).isEqualTo("Заступник директора з НР");
        assertThat(draft.signatoryName()).isEqualTo("Микола ПОЛІЩУК");
    }

    /** The editor numbers the draft's rows: the header, the section title and empty rows of Word do not count. */
    @Test
    void locationsCountTheRowsAPersonSeesInTheEditor() throws IOException {
        XWPFDocument document = new XWPFDocument();
        paragraph(document, "Р О З П О Р Я Д Ж Е Н Н Я  №29");
        paragraph(document, "На 19 жовтня 2026 рік");
        XWPFTable table = document.createTable(1, 8);
        fill(table.getRow(0), "Група", "Пара", "За розкладом", "", "Причина заміни", "По заміні", "", "Ауд");
        row(table, "4КІ1", "2", "СТП", "Кренцін", "Зв.зам.", "НДКС", "Непийвода", "6");
        row(table, "", "", "", "", "", "", "", "");
        row(table, "", "3", "СТП", "Кренцін", "Відп.", "Ін.мова", "Елісеєва", "6");
        merge(row(table, "ЗАМІНА АУДИТОРІЙ", "", "", "", "", "", "", ""), 0, 8);
        row(table, "1РТ1", "1", "", "", "", "", "", "401");
        Issues issues = new Issues();

        OrderDraft draft = parser.parse(bytes(document), issues);

        assertThat(draft.rows()).extracting(Row::location)
                .containsExactly("таблиця, рядок 1", "таблиця, рядок 2", "таблиця, рядок 3");
        assertThat(issues.rows()).filteredOn(issue -> issue.message().contains("не вказано групи")).singleElement()
                .satisfies(issue -> assertThat(issue.location()).isEqualTo("таблиця, рядок 2"));
    }

    @Test
    void amendmentKeepsTheParentNumber() throws IOException {
        OrderDraft draft = parser.parse(collegeOrder("ДОПОВНЕННЯ до розпорядження №35"), new Issues());
        assertThat(draft.kind()).isEqualTo(OrderKind.AMENDMENT);
        assertThat(draft.parentNumber()).isEqualTo(35);
        assertThat(draft.number()).isNull();
    }

    /**
     * DOMAIN §8: the system's own DOCX prints a merge of subgroups on the right side as one merged
     * cell «Об'єднання підгруп: Ін.мова (Можаровська) — обидві підгрупи».
     */
    @Test
    void mergedSubgroupsRowKeepsItsTypeDisciplineAndTeacher() throws IOException {
        XWPFDocument document = new XWPFDocument();
        paragraph(document, "Р О З П О Р Я Д Ж Е Н Н Я  №36");
        paragraph(document, "На 20 жовтня 2026 рік");
        XWPFTable table = document.createTable(1, 8);
        XWPFTableRow header = table.getRow(0);
        fill(header, "Група", "Пара", "За розкладом", "", "Причина заміни", "По заміні", "", "Ауд");
        merge(header, 5, 2);
        merge(header, 2, 2);
        merge(row(table, "1ТК1", "2", "Ін.мова", "Крисак Л. (п.)", "Відп.",
                "Об’єднання підгруп: Ін.мова (Можаровська) — обидві підгрупи", "", "12"), 5, 2);
        merge(row(table, "1ТК2", "3", "Ін.мова", "Крисак Л. (п.)", "Відп.",
                "Об'єднання підгруп — обидві підгрупи", "", ""), 5, 2);

        OrderDraft draft = parser.parse(bytes(document), new Issues());

        assertThat(draft.rows()).extracting(Row::rowType)
                .containsExactly(OrderRowType.MERGE_SUBGROUPS, OrderRowType.MERGE_SUBGROUPS);
        assertThat(draft.rows().getFirst()).extracting(Row::fromDiscipline, Row::fromTeacher, Row::toDiscipline,
                Row::toTeacher, Row::roomText).containsExactly("Ін.мова", "Крисак Л. (п.)", "Ін.мова", "Можаровська", "12");
        assertThat(draft.rows().getLast()).extracting(Row::toDiscipline, Row::toTeacher).containsExactly(null, null);
    }

    @Test
    void documentWithoutOrderTableIsRejected() throws IOException {
        XWPFDocument document = new XWPFDocument();
        document.createParagraph().createRun().setText("Просто лист");
        assertThatThrownBy(() -> parser.parse(bytes(document), new Issues()))
                .isInstanceOf(ImportParseException.class)
                .hasMessageContaining("таблиці розпорядження");
    }

    /** A crafted grid span (two billion columns) is cut to Word's 63 instead of filling the heap. */
    @Test
    @org.junit.jupiter.api.Timeout(value = 30, threadMode = org.junit.jupiter.api.Timeout.ThreadMode.SEPARATE_THREAD)
    void aCraftedGridSpanDoesNotExhaustMemory() throws IOException {
        XWPFDocument document = new XWPFDocument();
        paragraph(document, "Р О З П О Р Я Д Ж Е Н Н Я  №35");
        paragraph(document, "На 19 жовтня 2026 рік");
        paragraph(document, "ПОНЕДІЛОК - ЗНАМЕННИК");
        XWPFTable table = document.createTable(1, 8);
        fill(table.getRow(0), "Група", "Пара", "За розкладом", "", "Причина заміни", "По заміні", "", "Ауд");
        XWPFTableRow crafted = row(table, "4КІ1", "2", "СТП", "Кренцін", "Зв.зам.", "НДКС", "Непийвода", "6");
        crafted.getCell(7).getCTTc().addNewTcPr().addNewGridSpan().setVal(BigInteger.valueOf(2_000_000_000));

        OrderDraft draft = parser.parse(bytes(document), new Issues());

        assertThat(draft.rows()).extracting(Row::groupCode, Row::roomText).containsExactly(tuple("4КІ1", "6"));
    }

    private static byte[] collegeOrder(String title) throws IOException {
        XWPFDocument document = new XWPFDocument();
        paragraph(document, title);
        paragraph(document, "По коледжу про деякі зміни в розкладі занять");
        paragraph(document, "На 19 жовтня 2026 рік");
        paragraph(document, "ПОНЕДІЛОК - ЗНАМЕННИК");
        XWPFTable table = document.createTable(1, 8);
        XWPFTableRow header = table.getRow(0);
        fill(header, "Група", "Пара", "За розкладом", "", "Причина заміни", "По заміні", "", "Ауд");
        merge(header, 5, 2);
        merge(header, 2, 2);
        row(table, "1ТК1", "1-4", "ЗУ", "Ємельяненко", "", "", "", "204");
        row(table, "1ОП2", "4", "", "", "", "БЖ", "Погосян", "403");
        merge(row(table, "1ТК1", "1", "Ін. мова", "Крисак Л. (п.)", "Відп.", "Пари не буде", "", ""), 5, 2);
        row(table, "4КІ1", "2", "СТП", "Кренцін", "Зв.зам.", "НДКС", "Непийвода", "6");
        XWPFTableRow subgroups = row(table, "1Ф", "4", "Ін.мова", "Харченко О.", "Зв.зам.", "Інформ.", "Овчар Ін.", "304");
        subgroups.getCell(3).addParagraph().createRun().setText("Михальчук");
        subgroups.getCell(6).addParagraph().createRun().setText("Овчар Ів.");
        subgroups.getCell(7).addParagraph().createRun().setText("309");
        row(table, "2ОД", "6", "НПРФ", "Яцуба", "Вичит.", "", "", "");
        merge(row(table, "1ОБ", "4", "За розкладом", "", "", "", "", ""), 2, 2);
        merge(row(table, "ЗАМІНА АУДИТОРІЙ", "", "", "", "", "", "", ""), 0, 8);
        row(table, "1РТ1", "1", "", "", "", "", "", "401");
        row(table, "", "", "", "", "", "", "", "");
        paragraph(document, "2КІ3 – Електрорадіомонтажна практика з 19.10.26р. по 30.10.26 р.");
        paragraph(document, "Групи 4КІ з 01.09.26р. по 31.10.26 навчаються – дистанційно.");
        paragraph(document, "Заступник директора з НР\t\t\tМикола ПОЛІЩУК");
        return bytes(document);
    }

    private static void paragraph(XWPFDocument document, String text) {
        document.createParagraph().createRun().setText(text);
    }

    private static XWPFTableRow row(XWPFTable table, String... cells) {
        XWPFTableRow row = table.createRow();
        fill(row, cells);
        return row;
    }

    private static void fill(XWPFTableRow row, String... cells) {
        while (row.getTableCells().size() < cells.length) {
            row.addNewTableCell();
        }
        for (int i = 0; i < cells.length; i++) {
            XWPFTableCell cell = row.getCell(i);
            cell.removeParagraph(0);
            cell.addParagraph().createRun().setText(cells[i]);
        }
    }

    /** Horizontal merge the way Word stores it: grid span on the first cell, the others removed. */
    private static XWPFTableRow merge(XWPFTableRow row, int first, int span) {
        XWPFTableCell cell = row.getCell(first);
        if (cell.getCTTc().getTcPr() == null) {
            cell.getCTTc().addNewTcPr();
        }
        cell.getCTTc().getTcPr().addNewGridSpan().setVal(BigInteger.valueOf(span));
        for (int i = 1; i < span; i++) {
            row.removeCell(first + 1);
        }
        return row;
    }

    private static byte[] bytes(XWPFDocument document) throws IOException {
        try (document; ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            document.write(out);
            return out.toByteArray();
        }
    }

    @Test
    void theSignatureLineIsSplitAtTheFirstSeparatorAfterTheDirector() {
        var tabs = OrderDocxParser.signatureOf("Заступник директора з НР\t\t\tМикола ПОЛІЩУК");
        assertThat(tabs.position()).isEqualTo("Заступник директора з НР");
        assertThat(tabs.name()).isEqualTo("Микола ПОЛІЩУК");

        var spaces = OrderDocxParser.signatureOf("В.о. директора коледжу    Іван ПЕТРЕНКО");
        assertThat(spaces.position()).isEqualTo("В.о. директора коледжу");
        assertThat(spaces.name()).isEqualTo("Іван ПЕТРЕНКО");

        assertThat(OrderDocxParser.signatureOf("В.о. директора коледжу Іван ПЕТРЕНКО")).as("one space only").isNull();
        // as the regular expression it replaced: the word is matched in lower case only
        assertThat(OrderDocxParser.signatureOf("Директор коледжу    Іван ПЕТРЕНКО")).as("capitalised").isNull();
        assertThat(OrderDocxParser.signatureOf("Голова комісії\t\tІван ПЕТРЕНКО")).as("no director").isNull();
        assertThat(OrderDocxParser.signatureOf("заступник директора    ")).as("no name").isNull();
        assertThat(OrderDocxParser.signatureOf("заступник директора\t\tІван\u2028ПЕТРЕНКО")).as("a line break").isNull();
    }

    /** The regular expression this replaced spun for days on such a line and hung an import worker. */
    @Test
    @org.junit.jupiter.api.Timeout(5)
    void aCraftedSignatureLineIsRejectedInLinearTime() {
        String crafted = "директор" + " ".repeat(200_000) + "a\u2028b";

        assertThat(OrderDocxParser.signatureOf(crafted)).isNull();
        assertThat(OrderDocxParser.signatureOf("директор" + " ".repeat(200_000) + "Іван ПЕТРЕНКО").name())
                .isEqualTo("Іван ПЕТРЕНКО");
    }
}
