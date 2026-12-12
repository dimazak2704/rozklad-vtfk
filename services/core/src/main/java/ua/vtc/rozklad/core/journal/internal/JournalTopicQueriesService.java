package ua.vtc.rozklad.core.journal.internal;

import java.time.LocalDate;
import java.util.Collection;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import ua.vtc.rozklad.core.journal.JournalTopicQueries;
import ua.vtc.rozklad.core.journal.TopicProgress;
import ua.vtc.rozklad.core.journal.internal.topics.TopicPlanDtos.TopicProgressDto;

/** {@link JournalTopicQueries} over {@link TopicPlanState}: three statements for any number of gradebooks. */
@Service
class JournalTopicQueriesService implements JournalTopicQueries {

    private final TopicPlanState state;
    private final JournalTime time;

    JournalTopicQueriesService(TopicPlanState state, JournalTime time) {
        this.state = state;
        this.time = time;
    }

    @Override
    @Transactional(readOnly = true)
    public Map<UUID, TopicProgress> topicProgress(Collection<UUID> gradebookIds) {
        LocalDate today = time.now().date();
        Map<UUID, TopicProgress> result = new LinkedHashMap<>();
        state.loadAll(gradebookIds).forEach((id, plan) -> {
            TopicProgressDto progress = plan.progress(today);
            result.put(id, plan.items().isEmpty() ? TopicProgress.NONE
                    : new TopicProgress(progress.topics(), progress.coveredTopics(), progress.plannedHours(),
                            progress.coveredHours(), progress.lagPairs()));
        });
        return result;
    }
}
