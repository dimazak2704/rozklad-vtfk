package ua.vtc.rozklad.officedocs;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.math.BigDecimal;
import java.math.BigInteger;
import java.time.LocalDate;
import java.util.List;
import org.junit.jupiter.api.Test;

class ReportModelTest {

    @Test
    void cellsKeepTypedValuesAndConvertEveryNumberToBigDecimal() {
        assertThat(Cell.of(5).value()).isEqualTo(BigDecimal.valueOf(5));
        assertThat(Cell.of(5L).value()).isEqualTo(BigDecimal.valueOf(5));
        assertThat(Cell.of((short) 5).value()).isEqualTo(BigDecimal.valueOf(5));
        assertThat(Cell.of((byte) 5).value()).isEqualTo(BigDecimal.valueOf(5));
        assertThat(Cell.of(BigInteger.TEN).value()).isEqualTo(BigDecimal.TEN);
        assertThat(Cell.of(4.25).value()).isEqualTo(new BigDecimal("4.25"));
        assertThat(Cell.of(4.5f).value()).isEqualTo(new BigDecimal("4.5"));
        assertThat(Cell.of(LocalDate.of(2026, 9, 1)).value()).isEqualTo(LocalDate.of(2026, 9, 1));
        assertThat(Cell.of(true).value()).isEqualTo(true);
        assertThat(Cell.of(null).isEmpty()).isTrue();
        assertThat(Cell.of("").isEmpty()).isTrue();
    }

    @Test
    void cellsRefuseUnsupportedTypesAndNonFiniteNumbers() {
        assertThatThrownBy(() -> Cell.of(new Object())).isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("Unsupported cell value type");
        assertThatThrownBy(() -> Cell.of(Double.NaN)).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> Cell.of(Float.POSITIVE_INFINITY)).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> new Cell(Cell.of(1), false, null, null)).isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    void cellOverridesAreImmutableCopies() {
        Cell plain = Cell.of("н");
        Cell decorated = plain.withBold().withFill(Fill.YELLOW).withComment("  поважна причина ");
        assertThat(plain.bold()).isFalse();
        assertThat(decorated.bold()).isTrue();
        assertThat(decorated.fill()).isEqualTo(Fill.YELLOW);
        assertThat(decorated.comment()).isEqualTo("поважна причина");
        assertThat(plain.withComment("  ").comment()).isNull();
        assertThat(Cell.of(decorated)).isSameAs(decorated);
    }

    @Test
    void textsDropXmlInvalidCharactersAndNormaliseLineEnds() {
        assertThat(Texts.clean("Бонда\u0001ренко\r\nО.\rП.\u000B")).isEqualTo("Бондаренко\nО.\nП.");
        assertThat(Texts.clean("ok￾\uD800!")).isEqualTo("ok!");
        assertThat(Texts.clean("emoji 😀")).isEqualTo("emoji 😀");
        assertThat(Texts.clean(null)).isNull();
        assertThatThrownBy(() -> Texts.clean("x".repeat(Texts.MAX_LENGTH + 1)))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> Texts.required(" \u0002 ", "A title")).hasMessage("A title must not be blank");
    }

    @Test
    void fillsAreSixHexDigits() {
        assertThat(new Fill("fff2cc").rgb()).isEqualTo("FFF2CC");
        assertThat(new Fill("FF0080").bytes()).containsExactly((byte) 0xFF, (byte) 0x00, (byte) 0x80);
        assertThatThrownBy(() -> new Fill("#FFF2CC")).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> new Fill("red")).isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    void columnsValidateWidthAndDecimals() {
        assertThat(Column.text("ПІБ", 60).align()).isEqualTo(Align.LEFT);
        assertThat(Column.decimal("Бал", 20, 2).decimals()).isEqualTo(2);
        assertThat(Column.number(null, 10).header()).isEmpty();
        assertThatThrownBy(() -> Column.text("ПІБ", 0)).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> Column.text("ПІБ", 401)).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> Column.text("ПІБ", Double.NaN)).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> Column.decimal("Бал", 20, 7)).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> Column.decimal("Бал", 20, -1)).isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    void tableChecksRowWidthsGroupsSeparatorsAndFrozenColumns() {
        Table.Builder base = Table.builder().column(Column.number("№", 10)).column(Column.text("ПІБ", 60));

        assertThatThrownBy(() -> Table.builder().build()).hasMessageContaining("at least one column");
        assertThatThrownBy(() -> copy(base).row(1).build()).hasMessageContaining("Row 1 has 1 cells");
        assertThatThrownBy(() -> copy(base).group("A", 1, 2).build()).hasMessageContaining("past the last column");
        assertThatThrownBy(() -> copy(base).group("A", 0, 1).group("B", 0, 2).build())
                .hasMessageContaining("overlap at column 0");
        assertThatThrownBy(() -> copy(base).row(1, "x").separatorAfter(2).build())
                .hasMessageContaining("after a data row 1..1");
        assertThatThrownBy(() -> copy(base).separatorAfter(0).build()).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> copy(base).separator()).isInstanceOf(IllegalStateException.class);
        assertThatThrownBy(() -> copy(base).frozenColumns(3).build()).hasMessageContaining("Frozen columns");
        assertThatThrownBy(() -> copy(base).fontSize(20).build()).hasMessageContaining("font size");

        Table table = copy(base).group("Студент", 0, 2).row(1, "x").row(Row.section("Секція")).row(2, "y")
                .separator().separatorAfter(1).separatorAfter(1).build();
        assertThat(table.headerRowCount()).isEqualTo(2);
        assertThat(table.separatorsAfter()).containsExactly(1, 3);
        assertThat(table.separatorAfterIndex(0)).isTrue();
        assertThat(table.separatorAfterIndex(1)).isFalse();
        assertThat(table.groupOf(1).label()).isEqualTo("Студент");
        assertThat(table.widthMm()).isEqualTo(70);
    }

    @Test
    void rowsReplaceNullCellsAndSectionRowsHaveOneCell() {
        Row row = new Row(java.util.Arrays.asList(Cell.of(1), null), RowStyle.BOLD);
        assertThat(row.cells().get(1).isEmpty()).isTrue();
        assertThatThrownBy(() -> new Row(List.of(Cell.of(1), Cell.of(2)), RowStyle.SECTION))
                .hasMessageContaining("exactly one cell");
        assertThatThrownBy(() -> Row.section(" ")).isInstanceOf(IllegalArgumentException.class);
        assertThat(Row.of(1, null, "x").cells()).hasSize(3);
    }

    @Test
    void headerGroupsAndBlocksValidateInput() {
        assertThatThrownBy(() -> new HeaderGroup("КП-1", -1, 2)).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> new HeaderGroup("КП-1", 0, 0)).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> new HeaderGroup(" ", 0, 1)).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> new KeyValueHeader(List.of())).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> new Signatures(List.of())).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> new Paragraph("x", Align.LEFT, false, false, 40))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> new LegendEntry("", "значення", null)).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> new Watermark("ЧЕРНЕТКА\nДРУГА")).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> new PageSetup(Orientation.PORTRAIT, -1, 10, 20, 30))
                .isInstanceOf(IllegalArgumentException.class);

        assertThat(Title.of("СПИСОК", "", " станом на 01.09 ").subtitles()).containsExactly("станом на 01.09");
        assertThat(new KeyValueHeader.Entry("Куратор", null).value()).isEmpty();
        assertThat(new Signatures.Signatory("Куратор", null).name()).isEmpty();
    }

    @Test
    void pageSetupKnowsTheContentWidthOfBothOrientations() {
        assertThat(PageSetup.a4Portrait().contentWidthMm()).isEqualTo(170);
        assertThat(PageSetup.a4Landscape().pageWidthMm()).isEqualTo(297);
        assertThat(PageSetup.a4Landscape().contentWidthMm()).isEqualTo(267);
    }

    @Test
    void builderSplitsSectionsAndRenamesAnEmptyFirstSection() {
        ReportDocument document = ReportDocument.builder("Журнал")
                .section("Математика")
                .table(Table.builder().column(Column.text("ПІБ", 60)).row("А").row("Б").build())
                .section("Фізика")
                .paragraph("Немає даних")
                .build();
        assertThat(document.sections()).extracting(Section::name).containsExactly("Математика", "Фізика");
        assertThat(document.rowCount()).isEqualTo(2);
        assertThat(document.sections().get(1).firstTable()).isNull();
        assertThat(document.hasWatermark()).isFalse();
        assertThat(document.page().orientation()).isEqualTo(Orientation.PORTRAIT);

        ReportDocument single = ReportDocument.builder("Список").build();
        assertThat(single.sections()).singleElement().extracting(Section::name).isEqualTo("Список");
        assertThatThrownBy(() -> ReportDocument.builder(" ")).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> new ReportDocument("x", PageSetup.a4Portrait(), List.of(), null, List.of()))
                .hasMessageContaining("at least one section");
    }

    private static Table.Builder copy(Table.Builder base) {
        Table template = base.build();
        return Table.builder().columns(template.columns());
    }
}
