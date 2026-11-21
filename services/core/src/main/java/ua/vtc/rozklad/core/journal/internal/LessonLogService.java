package ua.vtc.rozklad.core.journal.internal;

import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.UUID;
import org.springframework.orm.ObjectOptimisticLockingFailureException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.node.JsonNodeFactory;
import tools.jackson.databind.node.ObjectNode;
import ua.vtc.rozklad.core.journal.AuditOp;
import ua.vtc.rozklad.core.journal.ColumnKind;
import ua.vtc.rozklad.core.journal.JournalChangeSource;
import ua.vtc.rozklad.core.journal.JournalColumn;
import ua.vtc.rozklad.core.journal.JournalColumnRepository;
import ua.vtc.rozklad.core.journal.LessonLog;
import ua.vtc.rozklad.core.journal.LessonLogRepository;
import ua.vtc.rozklad.core.journal.internal.GradebookDtos.LessonLogDto;
import ua.vtc.rozklad.core.journal.internal.GradebookDtos.LessonLogRequest;
import ua.vtc.rozklad.core.journal.internal.JournalTime.Now;
import ua.vtc.rozklad.core.shared.error.BusinessRuleException;
import ua.vtc.rozklad.core.shared.error.NotFoundException;

/**
 * The topic of a pair (OWNER-FEEDBACK D-F3): {@code PUT /api/me/journal/columns/{cid}/log}. Whoever writes the
 * column's cells writes its topic (the owner, ADMIN with a reason, a substitute on its own pair while its access
 * lasts; an owner of some subgroups only for those subgroups' pairs); unlike a cell, a topic may be written before
 * the pair starts and in a hidden column, not in an orphaned one. The row is created by the first write and kept when
 * the topic is cleared, so its version stays the one optimistic lock. Every change is audited (CONFIG) and bumps the
 * gradebook's revision.
 */
@Service
public class LessonLogService {

    /** Reasons a cell is read-only that do not stop a topic: it may be planned ahead and kept in a hidden column. */
    private static final List<String> TOPIC_ALLOWED = List.of(JournalProblems.PAIR_NOT_STARTED,
            JournalProblems.COLUMN_HIDDEN);
    private static final Map<String, String> DETAILS = Map.of(
            JournalProblems.READ_ONLY_ROLE, "Тему цієї пари записує її викладач.",
            JournalProblems.SUBSTITUTE_EXPIRED, "Строк, протягом якого заміна вносить дані пари, минув.",
            JournalProblems.OTHER_SUBGROUP, "Цю підгрупу веде інший викладач: тему її пари записує він.");
    static final String ORPHANED = "Пари вже немає в розкладі: перенесіть стовпець на іншу пару або видаліть його.";
    static final String NOT_LESSON = "Тему записують лише для пари розкладу, не для власного стовпця.";

    private final JournalAccess journalAccess;
    private final JournalColumnRepository columns;
    private final LessonLogRepository logs;
    private final JournalAudit audit;
    private final JournalEvents events;
    private final JournalTime time;
    private final JournalProperties properties;

    LessonLogService(JournalAccess journalAccess, JournalColumnRepository columns, LessonLogRepository logs,
                     JournalAudit audit, JournalEvents events, JournalTime time, JournalProperties properties) {
        this.journalAccess = journalAccess;
        this.columns = columns;
        this.logs = logs;
        this.audit = audit;
        this.events = events;
        this.time = time;
        this.properties = properties;
    }

    /**
     * Sets or clears the topic of a LESSON column.
     *
     * @throws NotFoundException 404 for an unknown column or one the caller does not see
     * @throws ObjectOptimisticLockingFailureException 409 when {@code version} is not the stored one (null: none
     *         stored)
     */
    @Transactional
    public LessonLogDto write(UUID columnId, LessonLogRequest request) {
        JournalColumn column = columns.findById(columnId)
                .orElseThrow(() -> NotFoundException.of("Стовпець", columnId));
        GradebookAccess access = journalAccess.resolveForCells(column.getGradebookId());
        if (!access.sees(column) && !access.ownsAsSubstitute(column)) {
            throw NotFoundException.of("Стовпець", columnId);
        }
        String reason = EntryBatchService.requireReason(access, request.reason());
        if (column.getKind() != ColumnKind.LESSON) {
            throw new BusinessRuleException(JournalProblems.COLUMN_NOT_LESSON, NOT_LESSON);
        }
        journalAccess.lockForWrite(access.gradebookId());
        Now now = time.now();
        String readOnly = CellRules.readOnlyReason(access, column, now.date(), now.time(), null,
                properties.substituteAccessDays());
        if (JournalProblems.COLUMN_ORPHANED.equals(readOnly)) {
            throw new BusinessRuleException(JournalProblems.COLUMN_ORPHANED, ORPHANED);
        }
        if (readOnly != null && !TOPIC_ALLOWED.contains(readOnly)) {
            throw JournalProblems.forbidden(JournalProblems.READ_ONLY_ROLE.equals(readOnly)
                    ? JournalProblems.NOT_OWNER : readOnly, DETAILS.get(readOnly));
        }
        Optional<LessonLog> stored = logs.findByColumnId(columnId);
        Long storedVersion = stored.map(LessonLog::getVersion).orElse(null);
        if (!Objects.equals(storedVersion, request.version())) {
            throw new ObjectOptimisticLockingFailureException(LessonLog.class, columnId);
        }
        String topic = request.topic() == null || request.topic().isBlank() ? null : request.topic().strip();
        LessonLog log = stored.orElseGet(() -> new LessonLog(access.gradebookId(), columnId));
        String before = stored.map(LessonLog::getTopic).orElse(null);
        if (stored.isPresent() && Objects.equals(before, topic)) {
            return LessonLogDto.of(log);
        }
        log.write(topic, access.actor());
        logs.saveAndFlush(log);
        audit.write(access.gradebookId(), AuditOp.CONFIG, access.actor(), access.accountId(), row -> row
                .cell(columnId, null, null).change(snapshot(stored.isPresent(), before), snapshot(true, topic))
                .reason(reason));
        long revision = journalAccess.bumpRevision(access.gradebookId());
        events.entriesChanged(access, revision, List.of(columnId), List.of(), JournalChangeSource.LESSON_LOG);
        return LessonLogDto.of(log);
    }

    private static ObjectNode snapshot(boolean exists, String topic) {
        return exists ? JsonNodeFactory.instance.objectNode().put("topic", topic) : null;
    }
}
