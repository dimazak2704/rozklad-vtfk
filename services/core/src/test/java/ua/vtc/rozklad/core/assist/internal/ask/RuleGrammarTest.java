package ua.vtc.rozklad.core.assist.internal.ask;

import static org.assertj.core.api.Assertions.assertThat;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
import java.util.stream.Stream;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.MethodSource;
import ua.vtc.rozklad.contracts.Parity;
import ua.vtc.rozklad.core.assist.internal.ask.RuleGrammar.Parsed;
import ua.vtc.rozklad.core.assist.internal.ask.RuleGrammar.Topic;
import ua.vtc.rozklad.core.calendar.SemesterInfo;

/**
 * The rules path on everyday phrasings (masked as core masks them: {@code [S1]} for a student of the roster). Today
 * is Friday 20.11.2026 in the autumn semester 01.09–31.12.2026.
 */
class RuleGrammarTest {

    static final LocalDate TODAY = LocalDate.of(2026, 11, 20);
    static final SemesterInfo AUTUMN = new SemesterInfo(UUID.randomUUID(), "Осінній", 1, "2026/2027",
            LocalDate.of(2026, 9, 1), LocalDate.of(2026, 12, 31), Parity.NUMERATOR, 17, 17, null, true);

    private static final QueryMetric ABS = QueryMetric.ABSENCE_HOURS;
    private static final QueryMetric AVG = QueryMetric.AVERAGE_GRADE;

    /**
     * One phrasing and what the rules must read from it ({@code null} = must stay unread).
     *
     * @param codes group codes in the raw text
     */
    record Case(String text, QueryMetric metric, List<String> codes, String from, String to, QueryComparator cmp,
                String threshold, QueryGroupBy groupBy, QueryOrder order, Integer limit) {

        @Override
        public String toString() {
            return text;
        }
    }

    static Stream<Arguments> phrasings() {
        return Stream.of(
                c("хто має більше 20 год пропусків у 4КІ1 за жовтень", ABS, "4КІ1", "2026-10-01", "2026-10-31",
                        QueryComparator.GT, "20", null, null, null),
                c("пропуски 4КІ1 цього тижня", ABS, "4КІ1", "2026-11-16", "2026-11-20", null, null, null, null, null),
                c("скільки годин пропустила група 4-КІ-1 минулого тижня", ABS, "4КІ1", "2026-11-09", "2026-11-15",
                        null, null, null, null, null),
                c("топ 5 прогульників 4кі1", ABS, "4КІ1", null, null, null, null, null, null, 5),
                c("пропуски без поважної причини в 4КІ1 з 1 жовтня", QueryMetric.UNEXCUSED_HOURS, "4КІ1",
                        "2026-10-01", "2026-11-20", null, null, null, null, null),
                c("середній бал 4КІ1 з БД", AVG, "4КІ1", null, null, null, null, null, null, null),
                c("у кого середній бал нижче 3 у 4КІ1", AVG, "4КІ1", null, null, QueryComparator.LT, "3", null,
                        null, null),
                c("хто має двійки в 4КІ1", QueryMetric.UNSATISFACTORY_COUNT, "4КІ1", null, null, null, null, null,
                        null, null),
                c("у кого більше 2 двійок з бази даних у 4КІ1", QueryMetric.UNSATISFACTORY_COUNT, "4КІ1", null, null,
                        QueryComparator.GT, "2", null, null, null),
                c("н/а у 4КІ1", QueryMetric.NOT_CERTIFIED_COUNT, "4КІ1", null, null, null, null, null, null, null),
                c("неатестовані в 4КІ1 з англійської", QueryMetric.NOT_CERTIFIED_COUNT, "4КІ1", null, null, null,
                        null, null, null, null),
                c("пропуски по дисциплінах у 4КІ1 за вересень", ABS, "4КІ1", "2026-09-01", "2026-09-30", null, null,
                        QueryGroupBy.DISCIPLINE, null, null),
                c("чому [S1] має 40 год", ABS, null, null, null, null, null, null, null, null),
                c("пропуски [S1] з БД за листопад", ABS, null, "2026-11-01", "2026-11-30", null, null, null, null,
                        null),
                c("оцінки [S2]", AVG, null, null, null, null, null, null, null, null),
                c("у кого найменше пропусків у 4КІ1", ABS, "4КІ1", null, null, null, null, null, QueryOrder.ASC,
                        null),
                c("перші 10 студентів 4КІ1 за пропусками за семестр", ABS, "4КІ1", "2026-09-01", "2026-11-20", null,
                        null, null, null, 10),
                c("хто пропустив щонайменше 12 годин у 4КІ1 вчора", ABS, "4КІ1", "2026-11-19", "2026-11-19",
                        QueryComparator.GTE, "12", null, null, null),
                c("пропуски моєї групи сьогодні", ABS, null, "2026-11-20", "2026-11-20", null, null, null, null, null),
                c("4КІ1 відсутні сьогодні", ABS, "4КІ1", "2026-11-20", "2026-11-20", null, null, null, null, null),
                c("скільки нб у 4КІ1 за 01.10–15.10", ABS, "4КІ1", "2026-10-01", "2026-10-15", null, null, null,
                        null, null),
                c("пропуски 4КІ1 з 05.10.2026 по 16.10.2026", ABS, "4КІ1", "2026-10-05", "2026-10-16", null, null,
                        null, null, null),
                c("середній бал по дисциплінах 4КІ1", AVG, "4КІ1", null, null, null, null, QueryGroupBy.DISCIPLINE,
                        null, null),
                c("у кого не менше 30 годин пропусків у 4КІ1 у жовтні", ABS, "4КІ1", "2026-10-01", "2026-10-31",
                        QueryComparator.GTE, "30", null, null, null),
                c("хто має середній менше 3,5 з бд 4КІ1", AVG, "4КІ1", null, null, QueryComparator.LT, "3.5", null,
                        null, null),
                c("пропуски 4KI1 цього місяця", ABS, "4КІ1", "2026-11-01", "2026-11-20", null, null, null, null, null),
                c("прогули 4КІ1 за минулий місяць", ABS, "4КІ1", "2026-10-01", "2026-10-31", null, null, null, null,
                        null),
                c("більш ніж 10 год пропусків 4 КІ 1 з 1 по 15 жовтня", ABS, "4КІ1", "2026-10-01", "2026-10-15",
                        QueryComparator.GT, "10", null, null, null),
                c("скільки всього пропусків у 4КІ1", ABS, "4КІ1", null, null, null, null, QueryGroupBy.GROUP, null,
                        null),
                c("20+ годин пропусків у 4КІ1 за останні 10 днів", ABS, "4КІ1", "2026-11-11", "2026-11-20",
                        QueryComparator.GTE, "20", null, null, null),
                c("пропуски у вересні-жовтні 4КІ1", ABS, "4КІ1", "2026-09-01", "2026-10-31", null, null, null, null,
                        null),
                c("Пропуски 4КІ1 позавчора по студентах", ABS, "4КІ1", "2026-11-18", "2026-11-18", null, null,
                        QueryGroupBy.STUDENT, null, null),
                c("хто з 4КІ1 не був на парах 18.11.2026", ABS, "4КІ1", "2026-11-18", "2026-11-18", null, null, null,
                        null, null),
                c("середній бал 4КІ1 за січень", AVG, "4КІ1", "2027-01-01", "2027-01-31", null, null, null, null,
                        null));
    }

    private static Arguments c(String text, QueryMetric metric, String code, String from, String to,
                               QueryComparator cmp, String threshold, QueryGroupBy groupBy, QueryOrder order,
                               Integer limit) {
        return Arguments.of(new Case(text, metric, code == null ? List.of() : List.of(code), from, to, cmp, threshold,
                groupBy, order, limit));
    }

    @ParameterizedTest(name = "{0}")
    @MethodSource("phrasings")
    void readsThePhrasing(Case expected) {
        Parsed parsed = RuleGrammar.parse(expected.text(), TODAY, AUTUMN);

        assertThat(parsed.metric()).as("metric").isEqualTo(expected.metric());
        assertThat(RuleGrammar.groupCodes(expected.text())).as("group codes").isEqualTo(expected.codes());
        if (expected.from() == null) {
            assertThat(parsed.period()).as("period").isNull();
        } else {
            assertThat(parsed.period()).as("period").isEqualTo(new QueryDsl.Period(LocalDate.parse(expected.from()),
                    LocalDate.parse(expected.to())));
        }
        assertThat(parsed.comparator()).as("comparator").isEqualTo(expected.cmp());
        if (expected.threshold() == null) {
            assertThat(parsed.threshold()).as("threshold").isNull();
        } else {
            assertThat(parsed.threshold()).as("threshold").isEqualByComparingTo(new BigDecimal(expected.threshold()));
        }
        assertThat(parsed.groupBy()).as("groupBy").isEqualTo(expected.groupBy());
        assertThat(parsed.order()).as("order").isEqualTo(expected.order());
        assertThat(parsed.limit()).as("limit").isEqualTo(expected.limit());
        assertThat(parsed.topic()).as("topic").isNull();
        assertThat(parsed.metricConflict()).as("conflict").isFalse();
    }

    @Test
    void studentsComeInOrderAndPlaceholdersAreFlagged() {
        Parsed parsed = RuleGrammar.parse("порівняй пропуски [S2] і [S1] та [S2]", TODAY, AUTUMN);
        assertThat(parsed.students()).containsExactly("[S2]", "[S1]");
        assertThat(parsed.nameAmbiguous()).isFalse();

        assertThat(RuleGrammar.parse("пропуски [NAME] у 4КІ1", TODAY, AUTUMN).nameAmbiguous()).isTrue();
        assertThat(RuleGrammar.parse("пропуски [PERSON] за жовтень", TODAY, AUTUMN).outsider()).isTrue();
        assertThat(RuleGrammar.parse("оцінки [INITIALS]", TODAY, AUTUMN).outsider()).isTrue();
    }

    @Test
    void topicsAnsweredElsewhereAreRecognised() {
        assertThat(RuleGrammar.parse("рейтинг 4КІ1", TODAY, AUTUMN).topic()).isEqualTo(Topic.RATING);
        assertThat(RuleGrammar.parse("борги 4КІ1", TODAY, AUTUMN).topic()).isEqualTo(Topic.DEBTS);
        assertThat(RuleGrammar.parse("хто не здав перездачу", TODAY, AUTUMN).topic()).isEqualTo(Topic.DEBTS);
        assertThat(RuleGrammar.parse("розклад 4КІ1 на завтра", TODAY, AUTUMN).topic()).isEqualTo(Topic.SCHEDULE);
        Parsed offTopic = RuleGrammar.parse("привіт, як справи?", TODAY, AUTUMN);
        assertThat(offTopic.metric()).isNull();
        assertThat(offTopic.topic()).isNull();
    }

    @Test
    void absencesAndGradesAtOnceAreAConflict() {
        Parsed parsed = RuleGrammar.parse("пропуски і оцінки 4КІ1", TODAY, AUTUMN);
        assertThat(parsed.metric()).isNull();
        assertThat(parsed.metricConflict()).isTrue();
    }

    @Test
    void whoQuestionsMyGroupAndSuperlativesAreRead() {
        assertThat(RuleGrammar.parse("хто пропускав сьогодні", TODAY, AUTUMN).who()).isTrue();
        assertThat(RuleGrammar.parse("у кого двійки", TODAY, AUTUMN).who()).isTrue();
        assertThat(RuleGrammar.parse("пропуски 4КІ1", TODAY, AUTUMN).who()).isFalse();
        assertThat(RuleGrammar.parse("оцінки моїх студентів", TODAY, AUTUMN).myGroup()).isTrue();
        assertThat(RuleGrammar.parse("у кого найкращий середній бал", TODAY, AUTUMN).best()).isTrue();
        assertThat(RuleGrammar.parse("найгірша відвідуваність", TODAY, AUTUMN).worst()).isTrue();
        assertThat(RuleGrammar.parse("топ прогульників 4КІ1", TODAY, AUTUMN).limit()).isEqualTo(10);
        assertThat(RuleGrammar.parse("топ 500 прогульників", TODAY, AUTUMN).limit()).isEqualTo(100);
    }

    @Test
    void groupCodesIgnoreUnitsDatesAndPseudonyms() {
        assertThat(RuleGrammar.groupCodes("з 1 по 15 жовтня")).isEmpty();
        assertThat(RuleGrammar.groupCodes("більше 2 год, 3 бали, 5 пар")).isEmpty();
        assertThat(RuleGrammar.groupCodes("у 4 кі 1")).isEmpty();
        assertThat(RuleGrammar.groupCodes("[S1] і [S12]")).isEmpty();
        assertThat(RuleGrammar.groupCodes("нижче 3 у 4КІ1")).containsExactly("4КІ1");
        assertThat(RuleGrammar.groupCodes("порівняй 4КІ1 і 3ВЕ")).containsExactly("4КІ1", "3ВЕ");
        assertThat(RuleGrammar.groupCodes(null)).isEmpty();
    }

    @Test
    void theResidualKeepsDisciplineWordsWithoutReadParts() {
        Parsed parsed = RuleGrammar.parse("у кого більше 2 двійок з бази даних у 4КІ1 за жовтень", TODAY, AUTUMN);
        assertThat(parsed.residual()).contains("бази даних").doesNotContain("4кі1").doesNotContain("жовт")
                .doesNotContain("2");
    }

    @Test
    void aBareDecimalIsAThresholdNotADate() {
        Parsed parsed = RuleGrammar.parse("середній нижче 3.5 у 4КІ1", TODAY, AUTUMN);
        assertThat(parsed.period()).isNull();
        assertThat(parsed.threshold()).isEqualByComparingTo("3.5");
    }

    @Test
    void anImpossibleDateIsNotAPeriod() {
        assertThat(RuleGrammar.parse("пропуски 4КІ1 за 31.02", TODAY, AUTUMN).period()).isNull();
        assertThat(RuleGrammar.parse("пропуски 4КІ1 з 20.11 по 01.11", TODAY, AUTUMN).period()).isNull();
    }
}
