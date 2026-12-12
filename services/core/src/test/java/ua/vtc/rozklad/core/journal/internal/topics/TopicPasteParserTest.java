package ua.vtc.rozklad.core.journal.internal.topics;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.groups.Tuple.tuple;

import org.junit.jupiter.api.Test;
import ua.vtc.rozklad.core.journal.TopicKind;
import ua.vtc.rozklad.core.journal.internal.topics.TopicPasteParser.Result;
import ua.vtc.rozklad.core.journal.internal.topics.TopicPasteParser.Row;
import ua.vtc.rozklad.core.journal.internal.topics.TopicPasteParser.Warning;

class TopicPasteParserTest {

    @Test
    void aTableWithAHeaderSplitsTopicsByKindAndKeepsSections() {
        Result result = TopicPasteParser.parse("""
                №\tНазва теми\tВсього\tЛекц.\tПракт.\tЛаб.
                Розділ 1. Основи баз даних
                1\tТема 1. Вступ\t2\t2\t-\t
                2\tТема 2. Реляційна модель\t6\t2\t\t4
                Разом за розділом\t8\t4\t0\t4
                """, 2);

        assertThat(result.rows()).extracting(Row::line, Row::section, Row::title, Row::kind, Row::hours)
                .containsExactly(
                        tuple(3, "Розділ 1. Основи баз даних", "Тема 1. Вступ", TopicKind.LECTURE, 2),
                        tuple(4, "Розділ 1. Основи баз даних", "Тема 2. Реляційна модель", TopicKind.LECTURE, 2),
                        tuple(4, "Розділ 1. Основи баз даних", "Тема 2. Реляційна модель", TopicKind.LAB, 4));
        assertThat(result.warnings()).isEmpty();
    }

    @Test
    void plainLinesTakeTrailingHoursAndTheKindFromTheTitle() {
        Result result = TopicPasteParser.parse("""
                Тема 1. Вступ — 2 год
                Лабораторна робота 1. Таблиці (4 год.)
                Практичне заняття: запити; 2
                Тема 4. Індекси
                """, 2);

        assertThat(result.rows()).extracting(Row::title, Row::kind, Row::hours, Row::hoursGuessed)
                .containsExactly(
                        tuple("Тема 1. Вступ", TopicKind.OTHER, 2, false),
                        tuple("Лабораторна робота 1. Таблиці", TopicKind.LAB, 4, false),
                        tuple("Практичне заняття: запити", TopicKind.PRACTICE, 2, false),
                        tuple("Тема 4. Індекси", TopicKind.OTHER, 2, true));
        assertThat(result.warnings()).extracting(Warning::line).containsExactly(4);
    }

    @Test
    void aRowWithSeveralNumbersAndNoHeaderTakesTheLastOneWithAWarning() {
        Result result = TopicPasteParser.parse("1\tТема 1. Вступ\t6\t4", 2);

        assertThat(result.rows()).extracting(Row::title, Row::hours).containsExactly(tuple("Тема 1. Вступ", 4));
        assertThat(result.warnings()).singleElement().extracting(Warning::message).asString()
                .startsWith("У рядку кілька чисел");
    }

    @Test
    void theTopicNumberIsNotTheHoursAndEmptyInputGivesNothing() {
        Result result = TopicPasteParser.parse("3\tТема 3. Нормалізація\n\n", 2);
        assertThat(result.rows()).extracting(Row::title, Row::hours, Row::hoursGuessed)
                .containsExactly(tuple("Тема 3. Нормалізація", 2, true));

        assertThat(TopicPasteParser.parse("", 2).rows()).isEmpty();
        assertThat(TopicPasteParser.parse(null, 2).rows()).isEmpty();
        assertThat(TopicPasteParser.parse("1\t2\t3", 2).warnings()).extracting(Warning::message)
                .containsExactly("Рядок без назви теми пропущено.");
    }

    @Test
    void headerRowsWithOnlyATotalColumnGiveTopicsOfOtherKind() {
        Result result = TopicPasteParser.parse("Тема\tЛекції\n Вступ \t2\nСемінар 1. Обговорення\t-", 2);

        assertThat(result.rows()).extracting(Row::title, Row::kind, Row::hours, Row::hoursGuessed)
                .containsExactly(tuple("Вступ", TopicKind.LECTURE, 2, false),
                        tuple("Семінар 1. Обговорення", TopicKind.SEMINAR, 2, true));
    }

    @Test
    void longTitlesAreCutAndTooManyTopicsAreFlagged() {
        String many = "Тема\t2\n".repeat(TopicPasteParser.MAX_TOPICS + 1);
        Result result = TopicPasteParser.parse(many, 2);
        assertThat(result.rows()).hasSize(TopicPasteParser.MAX_TOPICS + 1);
        assertThat(result.warnings()).extracting(Warning::message).anyMatch(text -> text.contains("не більше 300"));

        Result longOne = TopicPasteParser.parse("т".repeat(700) + "\t2", 2);
        assertThat(longOne.rows().getFirst().title()).hasSize(500);
    }
}
