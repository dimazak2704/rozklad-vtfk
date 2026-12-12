package ua.vtc.rozklad.core.journal.internal;

import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Collection;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.stereotype.Component;
import ua.vtc.rozklad.contracts.ChangeKind;
import ua.vtc.rozklad.core.accounting.AccountingQueries;
import ua.vtc.rozklad.core.journal.JournalColumn;
import ua.vtc.rozklad.core.journal.LessonLog;
import ua.vtc.rozklad.core.journal.TopicKind;
import ua.vtc.rozklad.core.journal.TopicPlanItem;
import ua.vtc.rozklad.core.journal.TopicPlanItemRepository;
import ua.vtc.rozklad.core.journal.internal.topics.TopicPlanDtos.TopicItemDto;
import ua.vtc.rozklad.core.journal.internal.topics.TopicPlanDtos.TopicProgressDto;
import ua.vtc.rozklad.core.journal.internal.topics.TopicSuggester;

/**
 * Loads what the topic plan reads are computed from (J-02) in a fixed number of statements, whatever the size of the
 * plan or the gradebook: the plans' topics (one), the pairs that take place with their logs (one: ACTIVE LESSON
 * columns, without pairs a CANCEL change made), and the hours per pair.
 */
@Component
class TopicPlanState {

    private final TopicPlanItemRepository items;
    private final AccountingQueries accounting;

    TopicPlanState(TopicPlanItemRepository items, AccountingQueries accounting) {
        this.items = items;
        this.accounting = accounting;
    }

    /** One gradebook's plan, pairs, suggestions and coverage. */
    record Plan(UUID gradebookId, List<TopicPlanItem> items, List<HeldPair> pairs, int hoursPerPair,
                TopicSuggester.Result result) {

        List<TopicSuggester.Topic> topics() {
            return items.stream().map(Plan::topic).toList();
        }

        static TopicSuggester.Topic topic(TopicPlanItem item) {
            return new TopicSuggester.Topic(item.getId(), item.getKind(), item.getHours(), item.getTitle());
        }

        List<TopicItemDto> itemDtos() {
            return items.stream().map(item -> new TopicItemDto(item.getId(), item.getPosition(), item.getSection(),
                    item.getTitle(), item.getKind(), item.getHours(), item.getSource(),
                    TopicSuggester.parts(item.getHours(), hoursPerPair),
                    result.covered().getOrDefault(item.getId(), 0))).toList();
        }

        TopicProgressDto progress(LocalDate today) {
            int planned = 0;
            int coveredHours = 0;
            for (TopicPlanItem item : items) {
                planned += item.getHours();
                int pairs = Math.min(result.covered().getOrDefault(item.getId(), 0),
                        TopicSuggester.parts(item.getHours(), hoursPerPair));
                coveredHours += Math.min(item.getHours(), pairs * hoursPerPair);
            }
            return new TopicProgressDto(items.size(), result.coveredTopics(topics(), hoursPerPair), planned,
                    coveredHours, result.lagPairs(today));
        }
    }

    /** A pair that takes place and its log ({@code null}: none). */
    record HeldPair(JournalColumn column, LessonLog log) {

        TopicSuggester.Pair pair() {
            return new TopicSuggester.Pair(column.getId(), column.date(), column.getSlotPair(),
                    column.getSubgroupNumber(), TopicKind.of(column.getLessonKind()),
                    log == null ? null : log.getTopic(), log == null ? null : log.getPlanItemId());
        }
    }

    Plan load(UUID gradebookId) {
        return loadAll(List.of(gradebookId)).get(gradebookId);
    }

    /** Every gradebook of {@code gradebookIds}, in that order; one with no plan has an empty one. */
    Map<UUID, Plan> loadAll(Collection<UUID> gradebookIds) {
        List<UUID> ids = gradebookIds.stream().distinct().toList();
        Map<UUID, Plan> plans = new LinkedHashMap<>();
        if (ids.isEmpty()) {
            return plans;
        }
        Map<UUID, List<TopicPlanItem>> itemsByGradebook = new HashMap<>();
        items.findAllByGradebookIdInOrderByPosition(ids).forEach(item ->
                itemsByGradebook.computeIfAbsent(item.getGradebookId(), key -> new ArrayList<>()).add(item));
        Map<UUID, List<HeldPair>> pairsByGradebook = new HashMap<>();
        for (Object[] row : items.findLessonPairs(ids)) {
            JournalColumn column = (JournalColumn) row[0];
            if (row[1] == ChangeKind.CANCEL) {
                continue;
            }
            pairsByGradebook.computeIfAbsent(column.getGradebookId(), key -> new ArrayList<>())
                    .add(new HeldPair(column, (LessonLog) row[2]));
        }
        int hoursPerPair = Math.max(1, accounting.hoursPerPair());
        for (UUID id : ids) {
            List<TopicPlanItem> plan = itemsByGradebook.getOrDefault(id, List.of());
            List<HeldPair> pairs = pairsByGradebook.getOrDefault(id, List.of());
            TopicSuggester.Result result = TopicSuggester.suggest(plan.stream().map(Plan::topic).toList(),
                    pairs.stream().map(HeldPair::pair).toList(), hoursPerPair);
            plans.put(id, new Plan(id, List.copyOf(plan), List.copyOf(pairs), hoursPerPair, result));
        }
        return plans;
    }
}
