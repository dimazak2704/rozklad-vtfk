package ua.vtc.rozklad.core.journal.internal.sheets;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import ua.vtc.rozklad.contracts.LessonKind;
import ua.vtc.rozklad.core.journal.internal.sheets.HeaderNormaliser.Token;
import ua.vtc.rozklad.core.journal.internal.sheets.HeaderNormaliser.Type;

class HeaderNormaliserTest {

    @ParameterizedTest(name = "«{0}» → {1}.{2}")
    @CsvSource(delimiter = '|', value = {
            "24.вер.|24|9|",
            "01.Жов|1|10|",
            "09.13|13|9|",
            "24.09|24|9|",
            "24/09|24|9|",
            "4.9|4|9|",
            "24.IX|24|9|",
            "24 вересня|24|9|",
            "3 листоп.|3|11|",
            "24.09.2026|24|9|2026",
            "24.09.26|24|9|2026",
            "2026-09-24|24|9|2026",
            "12.12|12|12|",
            "  05.10  |5|10|"})
    void readsDates(String header, int day, int month, Integer year) {
        Token token = HeaderNormaliser.read(header);

        assertThat(token.type()).isEqualTo(Type.DATE);
        assertThat(token.day()).isEqualTo(day);
        assertThat(token.month()).isEqualTo(month);
        assertThat(token.year()).isEqualTo(year);
    }

    @ParameterizedTest(name = "«{0}» → pair {1}")
    @CsvSource(delimiter = '|', value = {
            "24.09 (2)|2",
            "24.09/3|3",
            "24.09 2п|2",
            "24.09 4 пара|4",
            "24.вер. п.2|2"})
    void readsPairHints(String header, int pair) {
        assertThat(HeaderNormaliser.read(header).pair()).isEqualTo(pair);
    }

    @Test
    void readsLessonKindHints() {
        assertThat(HeaderNormaliser.read("24.09 лаб").kind()).isEqualTo(LessonKind.LAB);
        assertThat(HeaderNormaliser.read("24.09 л/р").kind()).isEqualTo(LessonKind.LAB);
        assertThat(HeaderNormaliser.read("24.09 пр.").kind()).isEqualTo(LessonKind.PRACTICE);
        assertThat(HeaderNormaliser.read("24.09 лек").kind()).isEqualTo(LessonKind.LECTURE);
        assertThat(HeaderNormaliser.read("24.09").kind()).isNull();
    }

    @ParameterizedTest(name = "«{0}» → {1} {2}")
    @CsvSource(delimiter = '|', value = {
            "КП|CONTROL_PERIOD|",
            "КП1|CONTROL_PERIOD|1",
            "1 КП|CONTROL_PERIOD|1",
            "К.П.|CONTROL_PERIOD|",
            "Кон. точка 2|CONTROL_PERIOD|2",
            "М.1|MODULE|1",
            "Модуль 2|MODULE|2",
            "Л.р.1|LAB|1",
            "ЛР 3|LAB|3",
            "Сем.|SEMESTER|",
            "Підсумкова|SEMESTER|",
            "Екз|EXAM|",
            "Залік|EXAM|",
            "Сер.|AVERAGE|",
            "Середній бал|AVERAGE|",
            "ПІБ|NAME|",
            "П.І.Б.|NAME|",
            "Прізвище, ім'я|NAME|",
            "№|NUMBER|",
            "№ з/п|NUMBER|",
            "Примітка|UNKNOWN|"})
    void readsStructuralColumns(String header, Type type, Integer number) {
        Token token = HeaderNormaliser.read(header);

        assertThat(token.type()).isEqualTo(type);
        assertThat(token.number()).isEqualTo(number);
    }

    @Test
    void rejectsImpossibleDatesAndKeepsEmpty() {
        assertThat(HeaderNormaliser.read("32.09").type()).isNotEqualTo(Type.DATE);
        assertThat(HeaderNormaliser.read("13.13").type()).isNotEqualTo(Type.DATE);
        assertThat(HeaderNormaliser.read("24.09.1999").type()).isNotEqualTo(Type.DATE);
        assertThat(HeaderNormaliser.read("").type()).isEqualTo(Type.EMPTY);
        assertThat(HeaderNormaliser.read(null).type()).isEqualTo(Type.EMPTY);
    }

    @Test
    void readsMonthNamesOfABand() {
        assertThat(HeaderNormaliser.monthName("Вересень")).isEqualTo(9);
        assertThat(HeaderNormaliser.monthName("жовт.")).isEqualTo(10);
        assertThat(HeaderNormaliser.monthName("XI")).isEqualTo(11);
        assertThat(HeaderNormaliser.monthName("ПІБ")).isNull();
        assertThat(HeaderNormaliser.monthName("12")).isNull();
    }
}
