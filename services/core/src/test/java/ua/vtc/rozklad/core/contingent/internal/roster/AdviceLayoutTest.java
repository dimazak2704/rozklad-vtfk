package ua.vtc.rozklad.core.contingent.internal.roster;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.List;
import java.util.Set;
import org.junit.jupiter.api.Test;
import ua.vtc.rozklad.core.contingent.RosterLayoutAdvisor.Advice;
import ua.vtc.rozklad.core.contingent.RosterLayoutAdvisor.Column;
import ua.vtc.rozklad.core.contingent.RosterLayoutAdvisor.NameOrder;
import ua.vtc.rozklad.core.contingent.RosterLayoutAdvisor.Role;

/** An AI layout is used only when it fits the real file: anything out of range falls back to the rules. */
class AdviceLayoutTest {

    private final RosterWorkbook workbook =
            new RosterWorkbookReader().read(RosterFixtures.read("02-pib-extra-columns.xlsx"));
    private final ShapeMasker.Masked masked = new ShapeMasker(RosterTestGroups.codes(), Set.of()).mask(workbook);

    @Test
    void aFittingAnswerBecomesTheLayout() {
        RosterLayout layout = RosterImportService.layout(advice("4КІ1", 2, 3, 12,
                List.of(new Column(1, Role.FULL_NAME), new Column(4, Role.RECORD_BOOK)), NameOrder.UNKNOWN),
                masked, workbook);

        assertThat(layout).isNotNull();
        assertThat(layout.columns()).containsEntry(1, ColumnRole.FULL_NAME).containsEntry(4, ColumnRole.RECORD_BOOK);
        // ПІБ без порядку — звичний «Прізвище Ім'я По батькові»
        assertThat(layout.nameOrder()).isEqualTo(NameOrder.LAST_FIRST_MIDDLE);
    }

    @Test
    void theOnlySheetMayGoWithoutAName() {
        assertThat(RosterImportService.layout(advice(null, 2, 3, null, List.of(new Column(1, Role.FULL_NAME)),
                NameOrder.LAST_FIRST_MIDDLE), masked, workbook)).isNotNull();
    }

    @Test
    void outOfRangeAnswersAreRejected() {
        List<Column> name = List.of(new Column(1, Role.FULL_NAME));
        assertThat(layout(advice("Інший", 2, 3, null, name, NameOrder.UNKNOWN))).as("unknown sheet").isNull();
        assertThat(layout(advice(null, 2, 3, null, List.of(new Column(40, Role.FULL_NAME)), NameOrder.UNKNOWN)))
                .as("column outside the sheet").isNull();
        assertThat(layout(advice(null, 90, 91, null, name, NameOrder.UNKNOWN))).as("rows below the end").isNull();
        assertThat(layout(advice(null, 5, 3, null, name, NameOrder.UNKNOWN))).as("header below data").isNull();
        assertThat(layout(advice(null, 2, 8, 4, name, NameOrder.UNKNOWN))).as("last before first").isNull();
        assertThat(layout(advice(null, 2, 3, null, List.of(new Column(1, Role.FULL_NAME), new Column(1, Role.NOTE)),
                NameOrder.UNKNOWN))).as("one column twice").isNull();
        assertThat(layout(advice(null, 2, 3, null, List.of(new Column(4, Role.RECORD_BOOK)), NameOrder.UNKNOWN)))
                .as("no name column").isNull();
        assertThat(layout(advice(null, 2, 3, null, List.of(new Column(6, Role.FULL_NAME)), NameOrder.UNKNOWN)))
                .as("a name column without any student").isNull();
    }

    @Test
    void anEndInsideTheShownRowsOfALongerListMeansToTheEnd() {
        byte[] file = RosterFixtures.xlsx(book -> {
            var sheet = book.createSheet("Аркуш1");
            RosterFixtures.put(sheet, 0, "ПІБ");
            int r = 1;
            for (RosterFixtures.Person person : RosterFixtures.people(13, 40)) {
                RosterFixtures.put(sheet, r++, person.full());
            }
        });
        RosterWorkbook longList = new RosterWorkbookReader().read(file);
        ShapeMasker.Masked shown = new ShapeMasker(RosterTestGroups.codes(), Set.of()).mask(longList);

        RosterLayout layout = RosterImportService.layout(advice(null, 1, 2, ShapeMasker.MAX_ROWS,
                List.of(new Column(0, Role.FULL_NAME)), NameOrder.LAST_FIRST_MIDDLE), shown, longList);

        assertThat(layout.lastDataRow()).isNull();
    }

    private RosterLayout layout(Advice advice) {
        return RosterImportService.layout(advice, masked, workbook);
    }

    private static Advice advice(String sheet, Integer header, int first, Integer last, List<Column> columns,
                                 NameOrder order) {
        return new Advice(false, sheet, header, first, last, columns, order, 0.9, List.of());
    }
}
