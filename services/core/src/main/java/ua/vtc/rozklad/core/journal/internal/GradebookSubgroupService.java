package ua.vtc.rozklad.core.journal.internal;

import jakarta.persistence.EntityManager;
import java.util.List;
import java.util.UUID;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.node.JsonNodeFactory;
import tools.jackson.databind.node.ObjectNode;
import ua.vtc.rozklad.core.contingent.DisciplineSubgroups;
import ua.vtc.rozklad.core.journal.AuditOp;
import ua.vtc.rozklad.core.journal.internal.GradebookDtos.SubgroupAssignmentDto;
import ua.vtc.rozklad.core.journal.internal.GradebookDtos.SubgroupsRequest;
import ua.vtc.rozklad.core.shared.error.BusinessRuleException;

/**
 * {@code /api/me/journal/gradebooks/{id}/subgroups} (design §11.12): the owner (or ADMIN, with a reason) splits the
 * students of the gradebook's discipline into subgroups, with the contingent's history and rules. Only a split
 * discipline (the load splits it, or its pairs are taught by subgroups) has subgroups: 422
 * {@code GRADEBOOK_NOT_SPLIT} otherwise. A change is audited (CONFIG) and bumps the revision.
 */
@Service
public class GradebookSubgroupService {

    static final String NOT_SPLIT = "Дисципліну не ділять на підгрупи: у навантаженні й розкладі немає підгруп.";

    private final JournalAccess journalAccess;
    private final DisciplineSubgroups subgroups;
    private final JournalAudit audit;
    private final EntityManager entityManager;

    GradebookSubgroupService(JournalAccess journalAccess, DisciplineSubgroups subgroups, JournalAudit audit,
                             EntityManager entityManager) {
        this.journalAccess = journalAccess;
        this.subgroups = subgroups;
        this.audit = audit;
        this.entityManager = entityManager;
    }

    @Transactional(readOnly = true)
    public List<SubgroupAssignmentDto> list(UUID gradebookId) {
        GradebookAccess access = journalAccess.resolve(gradebookId);
        return dtos(access, subgroups.rows(access.semesterId(), access.groupId(), access.disciplineId()));
    }

    @Transactional
    public List<SubgroupAssignmentDto> assign(UUID gradebookId, SubgroupsRequest request) {
        GradebookAccess access = journalAccess.resolveForManagement(gradebookId);
        String reason = EntryBatchService.requireReason(access, request.reason());
        if (!split(access)) {
            throw new BusinessRuleException(JournalProblems.NOT_SPLIT, NOT_SPLIT);
        }
        // підгрупи вирішують, хто в яких стовпцях: закрита відомість їх не змінює (3-1a)
        journalAccess.lockOpen(gradebookId);
        List<DisciplineSubgroups.Row> rows = subgroups.assign(access.semesterId(), access.groupId(),
                access.disciplineId(), request.from(), request.items().stream()
                        .map(item -> new DisciplineSubgroups.Item(item.studentId(), item.subgroupNumber()))
                        .toList());
        ObjectNode after = JsonNodeFactory.instance.objectNode()
                .put("subgroups", request.items().size())
                .put("from", request.from() == null ? null : request.from().toString());
        audit.write(gradebookId, AuditOp.CONFIG, access.actor(), access.accountId(), row -> row
                .change(null, after).reason(reason));
        journalAccess.bumpRevision(gradebookId);
        return dtos(access, rows);
    }

    /** The load splits the discipline, or some of its columns belong to a subgroup. */
    private boolean split(GradebookAccess access) {
        if (access.split()) {
            return true;
        }
        return !entityManager.createQuery("""
                        select c.id from JournalColumn c where c.gradebookId = :id and c.subgroupNumber > 0
                        """, UUID.class)
                .setParameter("id", access.gradebookId())
                .setMaxResults(1)
                .getResultList().isEmpty();
    }

    private static List<SubgroupAssignmentDto> dtos(GradebookAccess access, List<DisciplineSubgroups.Row> rows) {
        return rows.stream()
                .map(row -> new SubgroupAssignmentDto(row.id(), row.studentId(), access.semesterId(), access.group(),
                        row.disciplineId() == null ? null : access.discipline(), row.subgroupNumber(),
                        row.validFrom(), row.validTo()))
                .toList();
    }
}
