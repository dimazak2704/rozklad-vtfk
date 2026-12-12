package ua.vtc.rozklad.core.journal.internal;

import jakarta.persistence.EntityManager;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import ua.vtc.rozklad.core.catalog.Discipline;
import ua.vtc.rozklad.core.journal.TopicPlanItem;
import ua.vtc.rozklad.core.journal.TopicPlanItemRepository;
import ua.vtc.rozklad.core.journal.internal.topics.TopicPlanDtos.ProgramTopicRequest;
import ua.vtc.rozklad.core.journal.internal.topics.TopicPlanDtos.ProgramTopicsImportRequest;
import ua.vtc.rozklad.core.journal.internal.topics.TopicPlanDtos.ProgramTopicsImportResultDto;
import ua.vtc.rozklad.core.shared.error.NotFoundException;

/**
 * {@code POST /api/admin/import/journal/disciplines/{id}/topic-plan[?dryRun=true]} (ADMIN or the importer's SERVICE
 * account, matcher 3): the topics the importer read from the discipline's program. They replace the discipline's
 * earlier program topics as a whole, so a repeated step is harmless; gradebook plans are not touched (a teacher copies
 * the program topics into a plan with {@code POST …/topic-plan/import-program}). {@code dryRun} checks and changes
 * nothing.
 */
@Service
public class ProgramTopicImportService {

    private final TopicPlanItemRepository items;
    private final EntityManager entityManager;

    ProgramTopicImportService(TopicPlanItemRepository items, EntityManager entityManager) {
        this.items = items;
        this.entityManager = entityManager;
    }

    @Transactional
    public ProgramTopicsImportResultDto apply(UUID disciplineId, ProgramTopicsImportRequest request, boolean dryRun) {
        if (entityManager.find(Discipline.class, disciplineId) == null) {
            throw NotFoundException.of("Дисципліна", disciplineId);
        }
        int hours = request.topics().stream().mapToInt(ProgramTopicRequest::hours).sum();
        if (dryRun) {
            return new ProgramTopicsImportResultDto(disciplineId, false, request.topics().size(), hours);
        }
        items.deleteAllOfDiscipline(disciplineId);
        List<TopicPlanItem> topics = new ArrayList<>();
        for (int i = 0; i < request.topics().size(); i++) {
            ProgramTopicRequest topic = request.topics().get(i);
            TopicPlanItem item = TopicPlanItem.ofDiscipline(disciplineId);
            String section = topic.section() == null || topic.section().isBlank() ? null : topic.section().strip();
            item.describe(i, section, topic.title().strip(), topic.kind(), topic.hours());
            topics.add(item);
        }
        items.saveAll(topics);
        return new ProgramTopicsImportResultDto(disciplineId, true, topics.size(), hours);
    }
}
