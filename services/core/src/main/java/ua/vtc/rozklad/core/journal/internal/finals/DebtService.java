package ua.vtc.rozklad.core.journal.internal.finals;

import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
import org.springframework.orm.ObjectOptimisticLockingFailureException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ObjectNode;
import ua.vtc.rozklad.core.journal.AuditOp;
import ua.vtc.rozklad.core.journal.ColumnKind;
import ua.vtc.rozklad.core.journal.GradeScale;
import ua.vtc.rozklad.core.journal.JournalChangeSource;
import ua.vtc.rozklad.core.journal.JournalColumn;
import ua.vtc.rozklad.core.journal.JournalColumnRepository;
import ua.vtc.rozklad.core.journal.JournalDebts;
import ua.vtc.rozklad.core.journal.internal.GradebookAccess;
import ua.vtc.rozklad.core.journal.internal.JournalAccess;
import ua.vtc.rozklad.core.journal.internal.JournalAudit;
import ua.vtc.rozklad.core.journal.internal.JournalEvents;
import ua.vtc.rozklad.core.journal.internal.finals.FinalsDtos.DebtDto;
import ua.vtc.rozklad.core.journal.internal.finals.FinalsDtos.RetakeRequest;
import ua.vtc.rozklad.core.journal.internal.finals.FinalsStore.BookRow;
import ua.vtc.rozklad.core.shared.error.BusinessRuleException;
import ua.vtc.rozklad.core.shared.error.FieldErrors;
import ua.vtc.rozklad.core.shared.error.NotFoundException;
import ua.vtc.rozklad.core.shared.time.TimeConfig;

/**
 * Academic debts (lane 3-1a, J-04, DEC-23): {@link JournalDebts} for other modules and the retake. A retake adds a
 * new audited value (op {@code RETAKE} on the final column; the grades already in the statement stay as they were)
 * and, when satisfactory, liquidates the debt; a failed one is counted and keeps the debt open. The statement stays
 * closed: a retake is the one write a closed statement takes.
 */
@Service
@Transactional(readOnly = true)
public class DebtService implements JournalDebts {

    static final String RETAKE_IN_FUTURE = "Дата перескладання не може бути пізніше сьогодні.";
    static final String RETAKE_BEFORE_OPENING = "Дата перескладання не може бути раніше дня, коли відкрито борг.";

    private final JournalAccess journalAccess;
    private final FinalsStore store;
    private final JournalColumnRepository columns;
    private final JournalAudit audit;
    private final JournalEvents events;
    private final JsonMapper json;
    private final Clock clock;

    @SuppressWarnings("java:S107") // перескладання пише борг, аудит і подію журналу
    DebtService(JournalAccess journalAccess, FinalsStore store, JournalColumnRepository columns, JournalAudit audit,
                JournalEvents events, JsonMapper json, Clock clock) {
        this.journalAccess = journalAccess;
        this.store = store;
        this.columns = columns;
        this.audit = audit;
        this.events = events;
        this.json = json;
        this.clock = clock;
    }

    @Override
    public List<Debt> debtsOfGroup(UUID groupId) {
        return store.debtsOfGroup(groupId);
    }

    @Override
    public List<Debt> debtsOfStudent(UUID studentId) {
        return store.debtsOfStudent(studentId);
    }

    @Override
    @Transactional
    public Debt setDueDate(UUID debtId, LocalDate dueDate, long version) {
        Debt debt = store.debt(debtId, true).orElseThrow(() -> NotFoundException.of("Борг", debtId));
        if (debt.version() != version) {
            throw new ObjectOptimisticLockingFailureException("journal_debt", debtId);
        }
        if (debt.status() == Status.LIQUIDATED) {
            throw new BusinessRuleException(FinalsProblems.DEBT_LIQUIDATED, FinalsProblems.DEBT_LIQUIDATED_DETAIL);
        }
        if (dueDate != null && dueDate.isBefore(day(debt.openedAt()))) {
            throw new BusinessRuleException(FinalsProblems.DEBT_DUE_BEFORE_OPENING,
                    FinalsProblems.DUE_BEFORE_OPENING_DETAIL);
        }
        store.setDueDate(debtId, dueDate, clock.instant());
        return store.debt(debtId, false).orElseThrow();
    }

    /**
     * {@code POST /api/me/journal/gradebooks/{id}/debts/{debtId}/retake}: the owner, or ADMIN with a reason, once
     * the statement is closed.
     *
     * @throws org.springframework.web.ErrorResponseException 409 {@code GRADEBOOK_NOT_CLOSED}
     * @throws BusinessRuleException 422 {@code DEBT_LIQUIDATED}
     * @throws ObjectOptimisticLockingFailureException 409 for a stale version
     */
    @Transactional
    public DebtDto retake(UUID gradebookId, UUID debtId, RetakeRequest request) {
        GradebookAccess access = journalAccess.resolveForManagement(gradebookId);
        String reason = FinalsProblems.reason(access, request.reason());
        journalAccess.lockForWrite(gradebookId);
        BookRow book = store.books(List.of(gradebookId)).get(gradebookId);
        if (book == null) {
            throw NotFoundException.of("Журнал", gradebookId);
        }
        Debt debt = store.debt(debtId, true).filter(found -> found.gradebookId().equals(gradebookId))
                .orElseThrow(() -> NotFoundException.of("Борг", debtId));
        if (!book.closed()) {
            throw FinalsProblems.notClosed(FinalsProblems.RETAKE_NOT_CLOSED_DETAIL);
        }
        if (debt.version() != request.version()) {
            throw new ObjectOptimisticLockingFailureException("journal_debt", debtId);
        }
        if (debt.status() == Status.LIQUIDATED) {
            throw new BusinessRuleException(FinalsProblems.DEBT_LIQUIDATED, FinalsProblems.DEBT_LIQUIDATED_DETAIL);
        }
        GradeScale scale = book.scale();
        LocalDate today = day(clock.instant());
        LocalDate on = request.on() == null ? today : request.on();
        FieldErrors errors = new FieldErrors();
        if (!scale.contains(request.grade())) {
            errors.add("grade", scale.outOfScaleDetail());
        }
        if (on.isAfter(today)) {
            errors.add("on", RETAKE_IN_FUTURE);
        } else if (on.isBefore(day(debt.openedAt()))) {
            errors.add("on", RETAKE_BEFORE_OPENING);
        }
        errors.throwIfAny();
        boolean liquidates = FinalCalculator.passes(request.grade(), scale);
        Instant now = clock.instant();
        store.retake(debtId, request.grade(), liquidates, on, access.actor(), now);
        UUID finalColumn = columns.findFirstByGradebookIdAndKind(gradebookId, ColumnKind.SEMESTER_FINAL)
                .map(JournalColumn::getId).orElse(null);
        Integer before = debt.lastAttemptGrade() != null ? debt.lastAttemptGrade() : debt.gradeAtClose();
        ObjectNode was = json.createObjectNode().put("debt", debt.status().name());
        if (before != null) {
            was.put("grade", before);
        }
        ObjectNode after = json.createObjectNode().put("grade", request.grade())
                .put("debt", liquidates ? Status.LIQUIDATED.name() : Status.OPEN.name())
                .put("on", on.toString());
        audit.write(gradebookId, AuditOp.RETAKE, access.actor(), access.accountId(), row -> row
                .cell(finalColumn, debt.studentId(), null)
                .change(was, after)
                .reason(reason));
        long revision = journalAccess.bumpRevision(gradebookId);
        events.entriesChanged(access, revision, finalColumn == null ? List.of() : List.of(finalColumn),
                List.of(debt.studentId()), JournalChangeSource.RETAKE);
        return DebtDto.of(store.debt(debtId, false).orElseThrow());
    }

    private static LocalDate day(Instant instant) {
        return instant.atZone(TimeConfig.KYIV).toLocalDate();
    }
}
