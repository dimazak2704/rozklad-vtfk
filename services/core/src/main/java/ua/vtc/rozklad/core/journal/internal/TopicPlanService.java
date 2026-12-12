package ua.vtc.rozklad.core.journal.internal;

import jakarta.persistence.EntityManager;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.springframework.orm.ObjectOptimisticLockingFailureException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.node.JsonNodeFactory;
import tools.jackson.databind.node.ObjectNode;
import ua.vtc.rozklad.core.journal.AuditOp;
import ua.vtc.rozklad.core.journal.Gradebook;
import ua.vtc.rozklad.core.journal.TopicPlanItem;
import ua.vtc.rozklad.core.journal.TopicPlanItemRepository;
import ua.vtc.rozklad.core.journal.TopicSource;
import ua.vtc.rozklad.core.journal.internal.topics.TopicPasteParser;
import ua.vtc.rozklad.core.journal.internal.topics.TopicPlanDtos.Mode;
import ua.vtc.rozklad.core.journal.internal.topics.TopicPlanDtos.ProgramCopyRequest;
import ua.vtc.rozklad.core.journal.internal.topics.TopicPlanDtos.ProgramTopicsDto;
import ua.vtc.rozklad.core.journal.internal.topics.TopicPlanDtos.TopicImportResultDto;
import ua.vtc.rozklad.core.journal.internal.topics.TopicPlanDtos.TopicItemRequest;
import ua.vtc.rozklad.core.journal.internal.topics.TopicPlanDtos.TopicPasteRequest;
import ua.vtc.rozklad.core.journal.internal.topics.TopicPlanDtos.TopicPlanDto;
import ua.vtc.rozklad.core.journal.internal.topics.TopicPlanDtos.TopicPlanRequest;
import ua.vtc.rozklad.core.journal.internal.topics.TopicPlanDtos.TopicRowDto;
import ua.vtc.rozklad.core.journal.internal.topics.TopicPlanDtos.TopicWarningDto;
import ua.vtc.rozklad.core.journal.internal.topics.TopicProblems;
import ua.vtc.rozklad.core.shared.error.BusinessRuleException;
import ua.vtc.rozklad.core.shared.error.FieldValidationException;

/**
 * A gradebook's topic plan (J-02): {@code GET/PUT /api/me/journal/gradebooks/{id}/topic-plan}, the paste of a
 * thematic plan as text and the copy of the discipline's program topics. Everyone with a role in the gradebook reads
 * the plan; the owner changes it, ADMIN with a reason. Every change replaces the whole list under the gradebook's
 * {@code topic_plan_version} (stale → 409), keeps the ids of the topics it keeps (so pairs stay linked to them) and is
 * audited (CONFIG, no column). The plan is not part of the gradebook read, so it does not bump the revision.
 */
@Service
public class TopicPlanService {

    private static final JsonNodeFactory JSON = JsonNodeFactory.instance;
    static final String UNKNOWN_TOPIC = "Такої теми в плані немає — оновіть сторінку.";
    static final String DUPLICATE_TOPIC = "Тема повторюється у списку.";

    private final JournalAccess journalAccess;
    private final TopicPlanItemRepository items;
    private final TopicPlanState state;
    private final JournalAudit audit;
    private final JournalTime time;
    private final EntityManager entityManager;

    TopicPlanService(JournalAccess journalAccess, TopicPlanItemRepository items, TopicPlanState state,
                     JournalAudit audit, JournalTime time, EntityManager entityManager) {
        this.journalAccess = journalAccess;
        this.items = items;
        this.state = state;
        this.audit = audit;
        this.time = time;
        this.entityManager = entityManager;
    }

    @Transactional(readOnly = true)
    public TopicPlanDto read(UUID gradebookId) {
        GradebookAccess access = journalAccess.resolve(gradebookId);
        return dto(access, planVersion(gradebookId));
    }

    /** Replaces the plan with {@code request.items()} in their order. */
    @Transactional
    public TopicPlanDto replace(UUID gradebookId, TopicPlanRequest request) {
        GradebookAccess access = journalAccess.resolveForManagement(gradebookId);
        String reason = EntryBatchService.requireReason(access, request.reason());
        journalAccess.lockForWrite(gradebookId);
        long version = bumpVersion(gradebookId, request.version());
        List<TopicPlanItem> stored = items.findAllByGradebookIdOrderByPosition(gradebookId);
        Map<UUID, TopicPlanItem> byId = new HashMap<>();
        stored.forEach(item -> byId.put(item.getId(), item));
        Set<UUID> seen = new HashSet<>();
        List<TopicPlanItem> next = new ArrayList<>();
        for (int i = 0; i < request.items().size(); i++) {
            TopicItemRequest topic = request.items().get(i);
            TopicPlanItem item;
            if (topic.id() == null) {
                item = TopicPlanItem.ofGradebook(gradebookId, TopicSource.MANUAL);
            } else if (!seen.add(topic.id())) {
                throw FieldValidationException.of("items[" + i + "].id", DUPLICATE_TOPIC);
            } else {
                item = byId.remove(topic.id());
                if (item == null) {
                    throw FieldValidationException.of("items[" + i + "].id", UNKNOWN_TOPIC);
                }
            }
            item.describe(i, blankToNull(topic.section()), topic.title().strip(), topic.kind(), topic.hours());
            next.add(item);
        }
        items.deleteAll(byId.values());
        items.flush();
        items.saveAll(next);
        items.flush();
        auditPlan(access, reason, "REPLACE", stored.size(), next.size(), version);
        return dto(access, version);
    }

    /** Topics read from pasted text; {@code dryRun} only shows them. */
    @Transactional
    public TopicImportResultDto paste(UUID gradebookId, TopicPasteRequest request, boolean dryRun) {
        GradebookAccess access = journalAccess.resolveForManagement(gradebookId);
        String reason = EntryBatchService.requireReason(access, request.reason());
        Mode mode = request.mode() == null ? Mode.APPEND : request.mode();
        TopicPlanState.Plan plan = state.load(gradebookId);
        TopicPasteParser.Result parsed = TopicPasteParser.parse(request.text(), plan.hoursPerPair());
        List<TopicRowDto> rows = parsed.rows().stream().map(row -> new TopicRowDto(row.line(), row.section(),
                row.title(), row.kind(), row.hours(), row.hoursGuessed())).toList();
        List<TopicWarningDto> warnings = parsed.warnings().stream()
                .map(warning -> new TopicWarningDto(warning.line(), warning.message())).toList();
        return importRows(access, plan, request.version(), mode, rows, warnings, TopicSource.PASTE, dryRun, reason,
                TopicProblems.PASTE_EMPTY, "У тексті не знайдено жодної теми.");
    }

    /** The discipline's program topics into the plan; {@code dryRun} only shows them. */
    @Transactional
    public TopicImportResultDto copyProgram(UUID gradebookId, ProgramCopyRequest request, boolean dryRun) {
        GradebookAccess access = journalAccess.resolveForManagement(gradebookId);
        String reason = EntryBatchService.requireReason(access, request.reason());
        Mode mode = request.mode() == null ? Mode.REPLACE : request.mode();
        TopicPlanState.Plan plan = state.load(gradebookId);
        List<TopicRowDto> rows = items.findAllByDisciplineIdOrderByPosition(access.disciplineId()).stream()
                .map(item -> new TopicRowDto(0, item.getSection(), item.getTitle(), item.getKind(), item.getHours(),
                        false)).toList();
        return importRows(access, plan, request.version(), mode, rows, List.of(), TopicSource.PROGRAM, dryRun, reason,
                TopicProblems.PROGRAM_TOPICS_MISSING, "Для цієї дисципліни ще не імпортовано теми з програми. "
                        + "Вставте теми текстом або попросіть адміністратора імпортувати програму дисципліни.");
    }

    private TopicImportResultDto importRows(GradebookAccess access, TopicPlanState.Plan plan, long expected,
                                            Mode mode, List<TopicRowDto> rows, List<TopicWarningDto> warnings,
                                            TopicSource source, boolean dryRun, String reason, String emptyCode,
                                            String emptyDetail) {
        UUID gradebookId = access.gradebookId();
        int kept = mode == Mode.APPEND ? plan.items().size() : 0;
        if (kept + rows.size() > TopicPasteParser.MAX_TOPICS) {
            throw new BusinessRuleException(TopicProblems.PLAN_TOO_LARGE, "У плані може бути не більше "
                    + TopicPasteParser.MAX_TOPICS + " тем, а вийшло б " + (kept + rows.size()) + ".");
        }
        if (dryRun) {
            if (planVersion(gradebookId) != expected) {
                throw new ObjectOptimisticLockingFailureException(Gradebook.class, gradebookId);
            }
            return new TopicImportResultDto(false, mode, rows, warnings, null);
        }
        if (rows.isEmpty()) {
            throw new BusinessRuleException(emptyCode, emptyDetail);
        }
        journalAccess.lockForWrite(gradebookId);
        long version = bumpVersion(gradebookId, expected);
        List<TopicPlanItem> stored = items.findAllByGradebookIdOrderByPosition(gradebookId);
        if (mode == Mode.REPLACE) {
            items.deleteAll(stored);
            items.flush();
        }
        List<TopicPlanItem> added = new ArrayList<>();
        for (int i = 0; i < rows.size(); i++) {
            TopicRowDto row = rows.get(i);
            TopicPlanItem item = TopicPlanItem.ofGradebook(gradebookId, source);
            item.describe(kept + i, row.section(), row.title(), row.kind(), row.hours());
            added.add(item);
        }
        items.saveAll(added);
        items.flush();
        auditPlan(access, reason, source.name() + "_" + mode.name(), stored.size(), kept + added.size(), version);
        return new TopicImportResultDto(true, mode, rows, warnings, dto(access, version));
    }

    TopicPlanDto dto(GradebookAccess access, long version) {
        TopicPlanState.Plan plan = state.load(access.gradebookId());
        return new TopicPlanDto(access.gradebookId(), version, access.manages(), access.writeNeedsReason(),
                plan.hoursPerPair(), plan.itemDtos(), plan.progress(time.now().date()),
                program(access.disciplineId()));
    }

    private ProgramTopicsDto program(UUID disciplineId) {
        Object[] row = items.programSummary(disciplineId).getFirst();
        long count = ((Number) row[0]).longValue();
        return count == 0 ? null
                : new ProgramTopicsDto((int) count, ((Number) row[1]).intValue(), (Instant) row[2]);
    }

    /** The plan's version as stored. */
    long planVersion(UUID gradebookId) {
        Object version = entityManager.createNativeQuery("SELECT topic_plan_version FROM gradebook WHERE id = :id")
                .setParameter("id", gradebookId).getSingleResult();
        return ((Number) version).longValue();
    }

    /** Checks {@code expected} against the stored version and moves it on; stale → 409. */
    private long bumpVersion(UUID gradebookId, long expected) {
        @SuppressWarnings("unchecked")
        List<Object> next = entityManager.createNativeQuery("""
                        UPDATE gradebook SET topic_plan_version = topic_plan_version + 1
                        WHERE id = :id AND topic_plan_version = :expected RETURNING topic_plan_version""")
                .setParameter("id", gradebookId)
                .setParameter("expected", expected)
                .getResultList();
        if (next.isEmpty()) {
            throw new ObjectOptimisticLockingFailureException(Gradebook.class, gradebookId);
        }
        return ((Number) next.getFirst()).longValue();
    }

    private void auditPlan(GradebookAccess access, String reason, String op, int before, int after, long version) {
        ObjectNode was = JSON.objectNode().put("topicPlanTopics", before).put("topicPlanVersion", version - 1);
        ObjectNode now = JSON.objectNode().put("topicPlanTopics", after).put("topicPlanVersion", version)
                .put("topicPlanChange", op);
        audit.write(access.gradebookId(), AuditOp.CONFIG, access.actor(), access.accountId(), row -> row
                .cell(null, null, null).change(was, now).reason(reason));
    }

    private static String blankToNull(String text) {
        return text == null || text.isBlank() ? null : text.strip();
    }
}
