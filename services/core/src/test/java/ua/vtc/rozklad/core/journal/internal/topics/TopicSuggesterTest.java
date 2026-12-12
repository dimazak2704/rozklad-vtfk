package ua.vtc.rozklad.core.journal.internal.topics;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import ua.vtc.rozklad.core.journal.TopicKind;
import ua.vtc.rozklad.core.journal.internal.topics.TopicSuggester.Pair;
import ua.vtc.rozklad.core.journal.internal.topics.TopicSuggester.Result;
import ua.vtc.rozklad.core.journal.internal.topics.TopicSuggester.Suggestion;
import ua.vtc.rozklad.core.journal.internal.topics.TopicSuggester.Topic;

class TopicSuggesterTest {

    private static final LocalDate MONDAY = LocalDate.of(2026, 11, 16);

    private final Topic intro = topic(TopicKind.LECTURE, 2, "Вступ");
    private final Topic models = topic(TopicKind.LECTURE, 4, "Моделі даних");
    private final Topic lab1 = topic(TopicKind.LAB, 2, "Лабораторна робота 1");
    private final Topic lab2 = topic(TopicKind.LAB, 2, "Лабораторна робота 2");

    @Test
    void aFourHourTopicCoversTwoPairsInParts() {
        Result result = TopicSuggester.suggest(List.of(intro, models), List.of(
                pair(0, 1, TopicKind.LECTURE), pair(1, 1, TopicKind.LECTURE), pair(2, 1, TopicKind.LECTURE),
                pair(3, 1, TopicKind.LECTURE)), 2);

        assertThat(result.suggestions()).extracting(Suggestion::topic)
                .containsExactly("Вступ", "Моделі даних (ч. 1/2)", "Моделі даних (ч. 2/2)");
        assertThat(result.suggestions()).extracting(Suggestion::planItemId)
                .containsExactly(intro.id(), models.id(), models.id());
    }

    @Test
    void pairsTakeTopicsOfTheirKindAndMixedPairsTakeAny() {
        Result result = TopicSuggester.suggest(List.of(intro, lab1, models, lab2), List.of(
                pair(0, 1, TopicKind.LAB), pair(0, 2, TopicKind.LECTURE), pair(1, 1, null),
                pair(2, 1, TopicKind.SEMINAR)), 2);

        assertThat(result.suggestions()).extracting(Suggestion::title)
                .containsExactly("Лабораторна робота 1", "Вступ", "Моделі даних", "Моделі даних");
    }

    @Test
    void loggedPairsCountAndPairsWithOwnTextTakeNothing() {
        Result result = TopicSuggester.suggest(List.of(intro, models), List.of(
                logged(pair(0, 1, TopicKind.LECTURE), "Вступ", intro.id()),
                logged(pair(1, 1, TopicKind.LECTURE), "Екскурсія", null),
                pair(2, 1, TopicKind.LECTURE)), 2);

        assertThat(result.suggestions()).extracting(Suggestion::topic).containsExactly("Моделі даних (ч. 1/2)");
        assertThat(result.covered()).containsEntry(intro.id(), 1).doesNotContainKey(models.id());
        assertThat(result.coveredTopics(List.of(intro, models), 2)).isEqualTo(1);
    }

    @Test
    void aCancelledPairIsLeftOutSoItsTopicFlowsToTheNextPair() {
        // пара 17.11 скасована: її стовпця немає, тому тема переходить на 18.11
        Result result = TopicSuggester.suggest(List.of(intro, models),
                List.of(pair(0, 1, TopicKind.LECTURE), pair(2, 1, TopicKind.LECTURE)), 2);

        assertThat(result.suggestions()).extracting(Suggestion::date, Suggestion::title)
                .containsExactly(org.assertj.core.groups.Tuple.tuple(MONDAY, "Вступ"),
                        org.assertj.core.groups.Tuple.tuple(MONDAY.plusDays(2), "Моделі даних"));
    }

    @Test
    void subgroupsGoSeparatelyAndCountWholeGroupPairs() {
        Result result = TopicSuggester.suggest(List.of(lab1, lab2), List.of(
                logged(subgroupPair(0, 1, 1), "Лабораторна робота 1", lab1.id()),
                subgroupPair(0, 2, 2), subgroupPair(1, 1, 1)), 2);

        assertThat(result.suggestions()).extracting(Suggestion::subgroup, Suggestion::title)
                .containsExactly(org.assertj.core.groups.Tuple.tuple(2, "Лабораторна робота 1"),
                        org.assertj.core.groups.Tuple.tuple(1, "Лабораторна робота 2"));

        Result shared = TopicSuggester.suggest(List.of(lab1, lab2), List.of(
                logged(pair(0, 1, TopicKind.LAB), "Лабораторна робота 1", lab1.id()), subgroupPair(1, 1, 1)), 2);
        assertThat(shared.suggestions()).extracting(Suggestion::title).containsExactly("Лабораторна робота 2");
    }

    @Test
    void lagCountsPastPairsWithoutTopicsAndAnExhaustedPlanSuggestsNothing() {
        Result result = TopicSuggester.suggest(List.of(intro), List.of(
                pair(0, 1, TopicKind.LECTURE), pair(1, 1, TopicKind.LECTURE)), 2);

        assertThat(result.suggestions()).hasSize(1);
        assertThat(result.lagPairs(MONDAY.plusDays(1))).isEqualTo(1);
        assertThat(result.lagPairs(MONDAY)).isZero();
        assertThat(TopicSuggester.suggest(List.of(), List.of(pair(0, 1, null)), 2).suggestions()).isEmpty();
    }

    @Test
    void partsRoundUpAndNeverDropBelowOne() {
        assertThat(TopicSuggester.parts(4, 2)).isEqualTo(2);
        assertThat(TopicSuggester.parts(3, 2)).isEqualTo(2);
        assertThat(TopicSuggester.parts(1, 2)).isEqualTo(1);
        assertThat(TopicSuggester.parts(6, 0)).isEqualTo(6);
    }

    @Test
    void aLongTitleIsCutSoThePartStillFits() {
        Topic longTopic = topic(TopicKind.OTHER, 4, "т".repeat(500));
        Result result = TopicSuggester.suggest(List.of(longTopic), List.of(pair(0, 1, null)), 2);

        String topic = result.suggestions().getFirst().topic();
        assertThat(topic).hasSize(500).endsWith(" (ч. 1/2)");
    }

    private static Topic topic(TopicKind kind, int hours, String title) {
        return new Topic(UUID.randomUUID(), kind, hours, title);
    }

    private static Pair pair(int day, int number, TopicKind kind) {
        return new Pair(UUID.randomUUID(), MONDAY.plusDays(day), number, 0, kind, null, null);
    }

    private static Pair subgroupPair(int day, int number, int subgroup) {
        return new Pair(UUID.randomUUID(), MONDAY.plusDays(day), number, subgroup, TopicKind.LAB, null, null);
    }

    private static Pair logged(Pair pair, String topic, UUID planItemId) {
        return new Pair(pair.columnId(), pair.date(), pair.pair(), pair.subgroup(), pair.kind(), topic, planItemId);
    }
}
