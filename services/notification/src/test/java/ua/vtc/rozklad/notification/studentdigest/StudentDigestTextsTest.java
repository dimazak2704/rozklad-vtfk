package ua.vtc.rozklad.notification.studentdigest;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalTime;
import java.util.List;
import java.util.UUID;
import java.util.stream.IntStream;
import org.junit.jupiter.api.Test;
import ua.vtc.rozklad.notification.core.StudentNotifyDtos.DigestItem;

/** Wording of the student digest and the retry pause. Synthetic disciplines only. */
class StudentDigestTextsTest {

    private static final UUID BOOK = UUID.fromString("9b000000-0000-4000-8000-000000000001");
    private static final Instant AT = Instant.parse("2026-11-20T09:15:00Z");

    @Test
    void gradesAreGroupedPerDisciplineInLessonOrder() {
        List<DigestItem> items = List.of(
                grade("Бази даних", LocalDate.of(2026, 11, 21), "4"),
                grade("Бази даних", LocalDate.of(2026, 11, 20), "5"),
                grade("Алгоритми", LocalDate.of(2026, 11, 20), "12"));

        assertThat(StudentDigestTexts.title("4КІ1", items)).isEqualTo("Нові оцінки · 4КІ1");
        assertThat(StudentDigestTexts.plain(items))
                .isEqualTo("Алгоритми — 12 (20.11)\nБази даних — 5 (20.11), 4 (21.11)");
    }

    @Test
    void absencesAreWordedAndNamedInTheTitle() {
        DigestItem missed = new DigestItem(BOOK, "Бази даних", UUID.randomUUID(), null, LocalDate.of(2026, 11, 20),
                "ABSENCE", "н", false, AT);
        DigestItem excused = new DigestItem(BOOK, "Бази даних", UUID.randomUUID(), null, LocalDate.of(2026, 11, 21),
                "ABSENCE", "нп", false, AT);

        assertThat(StudentDigestTexts.title("4КІ1", List.of(missed))).isEqualTo("Нові пропуски · 4КІ1");
        assertThat(StudentDigestTexts.title("4КІ1", List.of(missed, grade("Алгоритми", null, "5"))))
                .isEqualTo("Нові оцінки й пропуски · 4КІ1");
        assertThat(StudentDigestTexts.plain(List.of(missed, excused)))
                .isEqualTo("Бази даних — пропуск (20.11), пропуск з поважної причини (21.11)");
    }

    @Test
    void anExcusedMarkIsWordedByItsFlagWhateverItsCode() {
        DigestItem excused = new DigestItem(BOOK, "Бази даних", UUID.randomUUID(), null, LocalDate.of(2026, 11, 22),
                "ABSENCE", "н", true, AT);

        assertThat(StudentDigestTexts.value(excused)).isEqualTo("пропуск з поважної причини (22.11)");
    }

    @Test
    void theLinkOpensTheDisciplineAndHighlightsASingleCell() {
        UUID column = UUID.randomUUID();
        DigestItem one = new DigestItem(BOOK, "Бази даних", column, null, LocalDate.of(2026, 11, 20), "GRADE", "5",
                false, AT);
        DigestItem sameColumn = new DigestItem(BOOK, "Бази даних", column, null, LocalDate.of(2026, 11, 20), "GRADE",
                "4", false, AT);
        DigestItem other = new DigestItem(UUID.randomUUID(), "Алгоритми", UUID.randomUUID(), null, null, "GRADE", "12",
                false, AT);

        assertThat(StudentDigests.link(List.of(one))).isEqualTo("/s/grades/" + BOOK + "?column=" + column);
        assertThat(StudentDigests.link(List.of(one, sameColumn))).isEqualTo("/s/grades/" + BOOK + "?column=" + column);
        assertThat(StudentDigests.link(List.of(one, grade("Бази даних", null, "3")))).isEqualTo("/s/grades/" + BOOK);
        assertThat(StudentDigests.link(List.of(one, other))).isEqualTo("/s/grades");
    }

    @Test
    void anUndatedColumnIsNamedByItsTitle() {
        DigestItem module = new DigestItem(BOOK, "Алгоритми", UUID.randomUUID(), "Модуль 1", null, "GRADE", "зар.", false,
                AT);

        assertThat(StudentDigestTexts.value(module)).isEqualTo("зар. (Модуль 1)");
    }

    @Test
    void theChatMessageEscapesNamesAndCarriesTheLink() {
        List<DigestItem> items = List.of(grade("Мережі <b>&", LocalDate.of(2026, 11, 20), "5"));

        String html = StudentDigestTexts.html("4КІ1", items, "\n<a href=\"https://x.test/s/grades?from=tg\">ok</a>");

        assertThat(html).startsWith("📊 <b>Нові оцінки · 4КІ1</b>\n\n<b>Мережі &lt;b&gt;&amp;</b> — 5 (20.11)")
                .endsWith("from=tg\">ok</a>");
    }

    @Test
    void aLongDigestIsCapped() {
        List<DigestItem> items = IntStream.range(0, 20)
                .mapToObj(i -> grade("Дисципліна " + (char) ('А' + i), LocalDate.of(2026, 11, 20), "5"))
                .toList();

        String plain = StudentDigestTexts.plain(items);

        assertThat(plain.lines()).hasSize(StudentDigestTexts.MAX_LINES + 1);
        assertThat(plain).endsWith("… і ще 5");
    }

    @Test
    void retriesWaitLongerEachTimeUpToTheCap() {
        StudentDigestProperties properties = new StudentDigestProperties(Duration.ofMinutes(30), LocalTime.of(19, 0),
                Duration.ofMinutes(1), 50, 12, Duration.ofMinutes(2), Duration.ofHours(1), Duration.ofDays(7),
                Duration.ofMinutes(2));

        assertThat(properties.backoff(1)).isEqualTo(Duration.ofMinutes(2));
        assertThat(properties.backoff(3)).isEqualTo(Duration.ofMinutes(8));
        assertThat(properties.backoff(11)).isEqualTo(Duration.ofHours(1));
    }

    private static DigestItem grade(String discipline, LocalDate date, String value) {
        return new DigestItem(BOOK, discipline, UUID.randomUUID(), null, date, "GRADE", value, false, AT);
    }
}
