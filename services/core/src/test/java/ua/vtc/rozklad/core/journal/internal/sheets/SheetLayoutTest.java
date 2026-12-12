package ua.vtc.rozklad.core.journal.internal.sheets;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.LocalDate;
import java.util.List;
import org.junit.jupiter.api.Test;
import ua.vtc.rozklad.core.journal.internal.sheets.HeaderNormaliser.Type;

class SheetLayoutTest {

    private static final LocalDate FALL_START = LocalDate.of(2026, 9, 1);
    private static final LocalDate FALL_END = LocalDate.of(2026, 12, 31);
    private static final LocalDate SPRING_START = LocalDate.of(2027, 1, 12);
    private static final LocalDate SPRING_END = LocalDate.of(2027, 6, 30);

    @Test
    void findsTheHeaderUnderATitleTheNameColumnAndTheStudentRows() {
        SheetsWorkbook.Sheet sheet = new SheetsWorkbook.Sheet("Аркуш1", List.of(
                List.of("Журнал групи 4КІ1"),
                List.of(),
                List.of("№", "ПІБ", "01.09", "04.вер.", "КП1", "Сер."),
                List.of("1", "Вербовенко Олег", "5", "н", "4", "4,5"),
                List.of("2", "Ясновичук М.І.", "", "4"),
                List.of("", "Середній бал групи", "4,5"),
                List.of("", "Викладач Кренцін М.Д.")));

        SheetLayout layout = SheetLayout.detect(sheet, FALL_START, FALL_END).orElseThrow();

        assertThat(layout.headerRow()).isEqualTo(2);
        assertThat(layout.nameColumn()).isEqualTo(1);
        assertThat(layout.rows()).extracting(SheetLayout.StudentRow::row).containsExactly(3, 4);
        assertThat(layout.columns()).extracting(SheetLayout.Column::date)
                .containsExactly(null, LocalDate.of(2026, 9, 1), LocalDate.of(2026, 9, 4), null, null);
        assertThat(layout.columns().get(3).token().type()).isEqualTo(Type.CONTROL_PERIOD);
    }

    @Test
    void readsABandOfMonthsAboveDayNumbers() {
        SheetsWorkbook.Sheet sheet = new SheetsWorkbook.Sheet("Аркуш1", List.of(
                List.of("", "", "Вересень", "Вересень", "Жовтень"),
                List.of("№", "Прізвище, ім'я", "1", "8", "6"),
                List.of("1", "Вербовенко Олег", "5", "4", "3")));

        SheetLayout layout = SheetLayout.detect(sheet, FALL_START, FALL_END).orElseThrow();

        assertThat(layout.headerRow()).isEqualTo(1);
        assertThat(layout.columns()).extracting(SheetLayout.Column::date).containsExactly(null,
                LocalDate.of(2026, 9, 1), LocalDate.of(2026, 9, 8), LocalDate.of(2026, 10, 6));
    }

    @Test
    void findsTheNameColumnWithoutAHeaderAndTakesTheSpringYear() {
        SheetsWorkbook.Sheet sheet = new SheetsWorkbook.Sheet("Аркуш1", List.of(
                List.of("", "", "15.01", "20.02"),
                List.of("1", "Вербовенко Олег", "5", "4"),
                List.of("2", "Ясновичук Марія", "3", "н")));

        SheetLayout layout = SheetLayout.detect(sheet, SPRING_START, SPRING_END).orElseThrow();

        assertThat(layout.nameColumn()).isEqualTo(1);
        assertThat(layout.columns()).extracting(SheetLayout.Column::date)
                .contains(LocalDate.of(2027, 1, 15), LocalDate.of(2027, 2, 20));
    }

    @Test
    void aSheetWithoutDatesOfTheSemesterHasNoLayout() {
        SheetsWorkbook.Sheet sheet = new SheetsWorkbook.Sheet("Аркуш1", List.of(
                List.of("ПІБ", "Телефон"),
                List.of("Вербовенко Олег", "0670000000")));

        assertThat(SheetLayout.detect(sheet, FALL_START, FALL_END)).isEmpty();
    }

    @Test
    void namesLookLikeTwoOrMoreWords() {
        assertThat(SheetLayout.looksLikeName("Вербовенко Олег")).isTrue();
        assertThat(SheetLayout.looksLikeName("Д'якон-Тихий Н.П.")).isTrue();
        assertThat(SheetLayout.looksLikeName("Вербовенко")).isFalse();
        assertThat(SheetLayout.looksLikeName("Група 4КІ1")).isFalse();
        assertThat(SheetLayout.looksLikeName("Всього пропусків")).isFalse();
    }
}
