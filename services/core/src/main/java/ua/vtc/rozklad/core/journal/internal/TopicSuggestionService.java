package ua.vtc.rozklad.core.journal.internal;

import java.time.LocalDate;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.function.Predicate;
import org.springframework.orm.ObjectOptimisticLockingFailureException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.node.JsonNodeFactory;
import tools.jackson.databind.node.ObjectNode;
import ua.vtc.rozklad.core.journal.AuditOp;
import ua.vtc.rozklad.core.journal.Gradebook;
import ua.vtc.rozklad.core.journal.JournalChangeSource;
import ua.vtc.rozklad.core.journal.LessonLog;
import ua.vtc.rozklad.core.journal.LessonLogRepository;
import ua.vtc.rozklad.core.journal.internal.topics.TopicPlanDtos.AcceptResultDto;
import ua.vtc.rozklad.core.journal.internal.topics.TopicPlanDtos.AcceptSuggestionsRequest;
import ua.vtc.rozklad.core.journal.internal.topics.TopicPlanDtos.AcceptedLogDto;
import ua.vtc.rozklad.core.journal.internal.topics.TopicPlanDtos.TopicSuggestionDto;
import ua.vtc.rozklad.core.journal.internal.topics.TopicPlanDtos.TopicSuggestionsDto;
import ua.vtc.rozklad.core.journal.internal.topics.TopicSuggester;
import ua.vtc.rozklad.core.shared.error.FieldValidationException;

/**
 * Ghost topics (J-02): {@code GET …/topic-suggestions} lists every pair of the gradebook without a topic and the
 * plan topic it should get ({@link TopicSuggester}); {@code POST …/topic-suggestions/accept} writes them as the
 * pairs' logs. Accepting is the owner's (ADMIN with a reason): under the gradebook's lock, against the plan version the
 * caller saw (stale → 409), only for pairs the caller writes (an owner of some subgroups: those subgroups' pairs). Each
 * written log is audited (CONFIG) like a typed topic; one accept bumps the revision once and publishes one change.
 */
@Service
public class TopicSuggestionService {

    private static final JsonNodeFactory JSON = JsonNodeFactory.instance;
    static final String NOTHING_CHOSEN = "Вкажіть пари або дату, до якої прийняти теми.";

    private final JournalAccess journalAccess;
    private final TopicPlanState state;
    private final TopicPlanService plans;
    private final LessonLogRepository logs;
    private final JournalAudit audit;
    private final JournalEvents events;
    private final JournalTime time;

    TopicSuggestionService(JournalAccess journalAccess, TopicPlanState state, TopicPlanService plans,
                           LessonLogRepository logs, JournalAudit audit, JournalEvents events, JournalTime time) {
        this.journalAccess = journalAccess;
        this.state = state;
        this.plans = plans;
        this.logs = logs;
        this.audit = audit;
        this.events = events;
        this.time = time;
    }

    @Transactional(readOnly = true)
    public TopicSuggestionsDto suggestions(UUID gradebookId) {
        GradebookAccess access = journalAccess.resolve(gradebookId);
        long version = plans.planVersion(gradebookId);
        TopicPlanState.Plan plan = state.load(gradebookId);
        LocalDate today = time.now().date();
        Set<UUID> visible = new HashSet<>();
        plan.pairs().stream().filter(pair -> access.sees(pair.column()))
                .forEach(pair -> visible.add(pair.column().getId()));
        List<TopicSuggestionDto> suggestions = plan.result().suggestions().stream()
                .filter(suggestion -> visible.contains(suggestion.columnId()))
                .map(TopicSuggestionService::dto).toList();
        return new TopicSuggestionsDto(gradebookId, version, today, access.manages(), suggestions,
                plan.progress(today));
    }

    @Transactional
    public AcceptResultDto accept(UUID gradebookId, AcceptSuggestionsRequest request) {
        GradebookAccess access = journalAccess.resolveForManagement(gradebookId);
        String reason = EntryBatchService.requireReason(access, request.reason());
        boolean byColumns = request.columnIds() != null && !request.columnIds().isEmpty();
        if (!byColumns && request.until() == null) {
            throw FieldValidationException.of("until", NOTHING_CHOSEN);
        }
        journalAccess.lockForWrite(gradebookId);
        if (plans.planVersion(gradebookId) != request.version()) {
            throw new ObjectOptimisticLockingFailureException(Gradebook.class, gradebookId);
        }
        TopicPlanState.Plan plan = state.load(gradebookId);
        Map<UUID, TopicPlanState.HeldPair> pairs = new HashMap<>();
        plan.pairs().forEach(pair -> pairs.put(pair.column().getId(), pair));
        Set<UUID> chosen = byColumns ? Set.copyOf(request.columnIds()) : Set.of();
        Predicate<TopicSuggester.Suggestion> wanted = byColumns
                ? suggestion -> chosen.contains(suggestion.columnId())
                : suggestion -> !suggestion.date().isAfter(request.until());
        List<LessonLog> written = new ArrayList<>();
        for (TopicSuggester.Suggestion suggestion : plan.result().suggestions()) {
            TopicPlanState.HeldPair pair = pairs.get(suggestion.columnId());
            if (!wanted.test(suggestion) || !access.writesSubgroup(pair.column())) {
                continue;
            }
            LessonLog log = pair.log() != null ? pair.log() : new LessonLog(gradebookId, suggestion.columnId());
            boolean existed = pair.log() != null;
            String topic = suggestion.topic();
            log.write(topic, suggestion.planItemId(), access.actor());
            written.add(logs.save(log));
            ObjectNode after = JSON.objectNode().put("topic", topic)
                    .put("planItemId", suggestion.planItemId().toString()).put("accepted", true);
            ObjectNode before = existed ? JSON.objectNode().putNull("topic") : null;
            audit.write(gradebookId, AuditOp.CONFIG, access.actor(), access.accountId(), row -> row
                    .cell(suggestion.columnId(), null, null).change(before, after).reason(reason));
        }
        if (written.isEmpty()) {
            return new AcceptResultDto(0, List.of(), access.revision());
        }
        logs.flush();
        List<AcceptedLogDto> saved = written.stream().map(log -> new AcceptedLogDto(log.getColumnId(), log.getTopic(),
                log.getPlanItemId(), log.getVersion())).toList();
        long revision = journalAccess.bumpRevision(gradebookId);
        events.entriesChanged(access, revision, saved.stream().map(AcceptedLogDto::columnId).toList(), List.of(),
                JournalChangeSource.LESSON_LOG);
        return new AcceptResultDto(saved.size(), saved, revision);
    }

    private static TopicSuggestionDto dto(TopicSuggester.Suggestion suggestion) {
        return new TopicSuggestionDto(suggestion.columnId(), suggestion.date(), suggestion.pair(),
                suggestion.subgroup(), suggestion.planItemId(), suggestion.part(), suggestion.parts(),
                suggestion.title(), suggestion.topic());
    }
}
