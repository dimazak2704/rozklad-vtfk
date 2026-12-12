package ua.vtc.rozklad.core.journal.internal;

import jakarta.persistence.criteria.Predicate;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Sort;
import org.springframework.data.jpa.domain.Specification;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import ua.vtc.rozklad.core.journal.AuditOp;
import ua.vtc.rozklad.core.journal.EntrySource;
import ua.vtc.rozklad.core.journal.GradeScale;
import ua.vtc.rozklad.core.journal.JournalChangeSource;
import ua.vtc.rozklad.core.journal.GradebookRole;
import ua.vtc.rozklad.core.journal.JournalColumn;
import ua.vtc.rozklad.core.journal.JournalColumnRepository;
import ua.vtc.rozklad.core.journal.JournalEntryAudit;
import ua.vtc.rozklad.core.journal.JournalEntryAuditRepository;
import ua.vtc.rozklad.core.journal.internal.GradebookDtos.AuditDto;
import ua.vtc.rozklad.core.journal.internal.GradebookDtos.EntryBatchResponse;
import ua.vtc.rozklad.core.journal.internal.GradebookDtos.EntryOp;
import ua.vtc.rozklad.core.journal.internal.GradebookDtos.EntryOpResult;
import ua.vtc.rozklad.core.journal.internal.GradebookDtos.OpStatus;
import ua.vtc.rozklad.core.journal.internal.JournalAudit.CellValues;
import ua.vtc.rozklad.core.shared.domain.Ids;
import ua.vtc.rozklad.core.shared.error.BusinessRuleException;
import ua.vtc.rozklad.core.shared.error.NotFoundException;
import ua.vtc.rozklad.core.shared.web.PageQuery;
import ua.vtc.rozklad.core.shared.web.PageResponse;

/**
 * The audit of a gradebook, newest first, for a cell, a column, a student or the whole gradebook (design §5), and
 * the restore of a cell's earlier value: a new audited write through the batch (§11.9), with the same checks as any
 * other write. A substitute sees the history of its own columns only, while its access to them lasts.
 */
@Service
public class JournalHistoryService {

    static final String NOT_RESTORABLE = "Відновити можна лише зміну клітинки.";

    private static final Set<AuditOp> CELL_OPS = Set.of(AuditOp.CREATE, AuditOp.UPDATE, AuditOp.DELETE);

    private final JournalAccess journalAccess;
    private final JournalEntryAuditRepository audits;
    private final JournalColumnRepository columns;
    private final EntryBatchService batches;

    JournalHistoryService(JournalAccess journalAccess, JournalEntryAuditRepository audits,
                          JournalColumnRepository columns, EntryBatchService batches) {
        this.journalAccess = journalAccess;
        this.audits = audits;
        this.columns = columns;
        this.batches = batches;
    }

    @Transactional(readOnly = true)
    public PageResponse<AuditDto> history(UUID gradebookId, UUID columnId, UUID studentId, PageQuery page) {
        GradebookAccess access = journalAccess.resolve(gradebookId);
        Set<UUID> ownColumns = access.role() == GradebookRole.SUBSTITUTE
                ? columns.findAllByGradebookIdOrderBySlotDateAscPositionAscSubgroupNumberAsc(gradebookId).stream()
                .filter(access::sees).map(JournalColumn::getId).collect(Collectors.toSet())
                : null;
        if (ownColumns != null && (ownColumns.isEmpty() || columnId != null && !ownColumns.contains(columnId))) {
            return new PageResponse<>(List.of(), page.page(), page.size(), 0);
        }
        Specification<JournalEntryAudit> filter = (root, query, cb) -> {
            List<Predicate> predicates = new ArrayList<>();
            predicates.add(cb.equal(root.get("gradebookId"), gradebookId));
            if (columnId != null) {
                predicates.add(cb.equal(root.get("columnId"), columnId));
            }
            if (studentId != null) {
                predicates.add(cb.equal(root.get("studentId"), studentId));
            }
            if (ownColumns != null) {
                predicates.add(root.get("columnId").in(ownColumns));
            }
            return cb.and(predicates.toArray(Predicate[]::new));
        };
        Page<JournalEntryAudit> found = audits.findAll(filter, PageRequest.of(page.page(), page.size(),
                Sort.by(Sort.Order.desc("at"), Sort.Order.desc("id"))));
        return PageResponse.of(found, JournalHistoryService::dto);
    }

    /**
     * Sets the cell back to its value before the audited change ({@code before}; none = the cell is cleared). The
     * mark is found by its code among the marks the caller sees now.
     */
    @Transactional
    public EntryOpResult restore(UUID gradebookId, UUID auditId, String requestReason) {
        GradebookAccess access = journalAccess.resolveForCells(gradebookId);
        String reason = EntryBatchService.requireReason(access, requestReason);
        JournalEntryAudit row = audits.findById(auditId)
                .filter(found -> found.getGradebookId().equals(gradebookId))
                .orElseThrow(() -> NotFoundException.of("Запис історії", auditId));
        if (!CELL_OPS.contains(row.getOp()) || row.getColumnId() == null || row.getStudentId() == null) {
            throw new BusinessRuleException(JournalProblems.AUDIT_NOT_RESTORABLE, NOT_RESTORABLE);
        }
        GradeScale scale = journalAccess.lockForCells(gradebookId).scale();
        CellValues before = JournalAudit.values(row.getBefore());
        EntryOp op;
        if (before == null) {
            op = new EntryOp();
            op.setOpId(Ids.newId());
            op.setColumnId(row.getColumnId());
            op.setStudentId(row.getStudentId());
            op.setClear(true);
        } else {
            op = EntryOp.replacing(Ids.newId(), row.getColumnId(), row.getStudentId(), before.grade(),
                    before.markCode(), before.comment(), before.labelId(), before.overrideReason());
            op.setCommentPublic(before.commentPublic());
        }
        EntryBatchResponse response = batches.run(access, scale, List.of(op), true, EntrySource.GRID,
                JournalChangeSource.RESTORE, reason);
        EntryOpResult result = response.results().getFirst();
        if (result.status() != OpStatus.APPLIED) {
            // атомарний пакет уже кинув би 422; сюди не доходимо, але не мовчимо
            throw new IllegalStateException("restore op was not applied: " + result.status());
        }
        return result;
    }

    private static AuditDto dto(JournalEntryAudit row) {
        return new AuditDto(row.getId(), row.getAt(), row.getActor(), row.getOp(), row.getColumnId(),
                row.getStudentId(), row.getBefore(), row.getAfter(), row.getReason(), row.getSource());
    }
}
