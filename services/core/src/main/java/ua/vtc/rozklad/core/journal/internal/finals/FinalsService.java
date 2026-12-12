package ua.vtc.rozklad.core.journal.internal.finals;

import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Collection;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import org.springframework.orm.ObjectOptimisticLockingFailureException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ObjectNode;
import ua.vtc.rozklad.core.contingent.ContingentQueries;
import ua.vtc.rozklad.core.contingent.GroupMember;
import ua.vtc.rozklad.core.identity.CurrentUserService;
import ua.vtc.rozklad.core.journal.AuditOp;
import ua.vtc.rozklad.core.journal.ColumnKind;
import ua.vtc.rozklad.core.journal.ColumnState;
import ua.vtc.rozklad.core.journal.JournalColumn;
import ua.vtc.rozklad.core.journal.JournalColumnRepository;
import ua.vtc.rozklad.core.journal.JournalDebts;
import ua.vtc.rozklad.core.journal.JournalFinals;
import ua.vtc.rozklad.core.journal.JournalStructureChanged;
import ua.vtc.rozklad.core.journal.internal.GradebookAccess;
import ua.vtc.rozklad.core.journal.internal.GradebookDtos.StudentNameDto;
import ua.vtc.rozklad.core.journal.GradebookRole;
import ua.vtc.rozklad.core.journal.internal.JournalAccess;
import ua.vtc.rozklad.core.journal.internal.JournalAudit;
import ua.vtc.rozklad.core.journal.internal.JournalEvents;
import ua.vtc.rozklad.core.journal.internal.JournalProblems;
import ua.vtc.rozklad.core.journal.internal.controlperiod.ControlPeriodCalculator;
import ua.vtc.rozklad.core.journal.internal.controlperiod.ControlPeriodGrid;
import ua.vtc.rozklad.core.journal.internal.controlperiod.ControlPeriodStore;
import ua.vtc.rozklad.core.journal.internal.controlperiod.ControlPeriodStore.StoredConfig;
import ua.vtc.rozklad.core.journal.internal.finals.FinalsAssembler.Sheet;
import ua.vtc.rozklad.core.journal.internal.finals.FinalsDtos.ChecklistItemDto;
import ua.vtc.rozklad.core.journal.internal.finals.FinalsDtos.CloseLogDto;
import ua.vtc.rozklad.core.journal.internal.finals.FinalsDtos.CloseRequest;
import ua.vtc.rozklad.core.journal.internal.finals.FinalsDtos.CloseResultDto;
import ua.vtc.rozklad.core.journal.internal.finals.FinalsDtos.FinalsDto;
import ua.vtc.rozklad.core.journal.internal.finals.FinalsDtos.ReopenRequest;
import ua.vtc.rozklad.core.journal.internal.finals.FinalsDtos.ReopenResultDto;
import ua.vtc.rozklad.core.journal.internal.finals.FinalsDtos.Severity;
import ua.vtc.rozklad.core.journal.internal.finals.FinalsStore.BookRow;
import ua.vtc.rozklad.core.journal.internal.finals.FinalsStore.CloseAction;
import ua.vtc.rozklad.core.journal.internal.finals.FinalsStore.DebtRow;
import ua.vtc.rozklad.core.shared.error.FieldErrors;
import ua.vtc.rozklad.core.shared.error.NotFoundException;
import ua.vtc.rozklad.core.shared.time.TimeConfig;

/**
 * The semester finals of the journal (lane 3-1a, J-03, J-04, DEC-23, DEC-24): the finals of a gradebook, the closing
 * of its statement with the checklist, the admin's reopen, and {@link JournalFinals} for other modules.
 *
 * <p>Closing (the owner, or ADMIN with a reason) needs every student of the roster on the final's date to have a
 * final (a blocker otherwise) and the warnings confirmed; it pins the formula and the control form on the gradebook,
 * opens a debt for every unsatisfactory, «нз» or «на» final of a discipline with an exam or a credit (a close after a
 * reopen reconciles: a new debt opens, an open one whose final is now satisfactory is withdrawn, a liquidated one
 * stays), logs the close and publishes {@code JournalSemesterClosed}. While closed, cells, columns, the formula, the
 * scale and the subgroups are locked (409 {@code FINALS_LOCKED}). Only ADMIN reopens, with a reason and the version.
 */
@Service
@Transactional(readOnly = true)
public class FinalsService implements JournalFinals {

    static final String FINALS_MISSING = "FINALS_MISSING";
    static final String UNFILLED_PAIRS = "UNFILLED_PAIRS";
    static final String PAIRS_AHEAD = "PAIRS_AHEAD";
    static final String OVERRIDES = "OVERRIDES";
    static final String DEBTS = "DEBTS";
    static final String SUBSTITUTE_DETAIL = "Підсумкові бачить власник журналу, куратор і адміністратор.";

    private final JournalAccess journalAccess;
    private final FinalsStore store;
    private final ControlPeriodStore controlPeriods;
    private final ContingentQueries contingent;
    private final JournalColumnRepository columns;
    private final JournalAudit audit;
    private final JournalEvents events;
    private final CurrentUserService currentUser;
    private final JsonMapper json;
    private final Clock clock;

    @SuppressWarnings("java:S107") // підсумкові збирають журнал, контингент, аудит і події
    FinalsService(JournalAccess journalAccess, FinalsStore store, ControlPeriodStore controlPeriods,
                  ContingentQueries contingent, JournalColumnRepository columns, JournalAudit audit,
                  JournalEvents events, CurrentUserService currentUser, JsonMapper json, Clock clock) {
        this.journalAccess = journalAccess;
        this.store = store;
        this.controlPeriods = controlPeriods;
        this.contingent = contingent;
        this.columns = columns;
        this.audit = audit;
        this.events = events;
        this.currentUser = currentUser;
        this.json = json;
        this.clock = clock;
    }

    // ---- reads ----

    /** {@code GET /api/me/journal/gradebooks/{id}/finals}: everyone who reads the whole gradebook. */
    public FinalsDto finals(UUID gradebookId) {
        GradebookAccess access = journalAccess.resolve(gradebookId);
        if (access.role() == GradebookRole.SUBSTITUTE) {
            throw JournalProblems.notOwner(SUBSTITUTE_DETAIL);
        }
        BookRow book = book(gradebookId);
        Roster roster = roster(access.groupId(), access.semesterStart(), access.semesterEnd(), book.endsOn());
        Loaded loaded = load(book, roster.studentIds());
        List<CloseLogDto> log = store.closeLog(gradebookId).stream()
                .map(row -> new CloseLogDto(row.action(), row.at(), row.actor(), row.reason(), row.debtsOpened(),
                        row.debtsWithdrawn()))
                .toList();
        return new FinalsDto(FinalsViews.state(loaded.sheet()), roster.names(), FinalsViews.values(loaded.sheet()),
                log, book.revision());
    }

    @Override
    public List<StudentFinal> finalsOf(UUID groupId, UUID semesterId) {
        Map<UUID, BookRow> books = store.booksOf(List.of(groupId), semesterId);
        if (books.isEmpty()) {
            return List.of();
        }
        BookRow any = books.values().iterator().next();
        Map<UUID, List<ControlPeriodCalculator.Column>> sources = controlPeriods.sources(books.keySet());
        Map<UUID, List<ControlPeriodGrid.Entry>> cells = controlPeriods.cells(books.keySet());
        Map<UUID, List<StoredConfig>> configs = new HashMap<>();
        controlPeriods.byGradebooks(books.keySet()).values()
                .forEach(config -> configs.computeIfAbsent(config.gradebookId(), id -> new ArrayList<>()).add(config));
        List<UUID> students = roster(groupId, null, null, any.endsOn()).studentIds().stream().sorted().toList();
        List<StudentFinal> finals = new ArrayList<>();
        for (BookRow book : books.values()) {
            Sheet sheet = FinalsAssembler.compute(book, sources.getOrDefault(book.gradebookId(), List.of()),
                    cells.getOrDefault(book.gradebookId(), List.of()),
                    configs.getOrDefault(book.gradebookId(), List.of()), students);
            sheet.results().forEach((studentId, result) -> finals.add(new StudentFinal(book.gradebookId(),
                    book.disciplineId(), studentId, result.value(), result.status(), result.passed(),
                    book.control(), book.scale(), book.closed())));
        }
        return finals;
    }

    @Override
    public List<Closure> closedState(Collection<UUID> groupIds, UUID semesterId) {
        return store.booksOf(groupIds, semesterId).values().stream()
                .map(book -> new Closure(book.gradebookId(), book.groupId(), book.disciplineId(), book.control(),
                        book.closedAt(), book.closedBy()))
                .toList();
    }

    // ---- closing ----

    /**
     * {@code POST /api/me/journal/gradebooks/{id}/close}: the owner, or ADMIN with a reason.
     *
     * @throws ua.vtc.rozklad.core.shared.error.BusinessRuleException 422 {@code FINALS_CLOSE_BLOCKED} or
     *         {@code FINALS_CLOSE_NEEDS_CONFIRMATION} with the checklist
     * @throws org.springframework.web.ErrorResponseException 409 {@code GRADEBOOK_ALREADY_CLOSED}
     * @throws ObjectOptimisticLockingFailureException 409 for a stale version
     */
    @Transactional
    public CloseResultDto close(UUID gradebookId, CloseRequest request) {
        GradebookAccess access = journalAccess.resolveForManagement(gradebookId);
        String reason = FinalsProblems.reason(access, request.reason());
        journalAccess.lockForWrite(gradebookId);
        BookRow book = book(gradebookId);
        if (book.version() != request.version()) {
            throw new ObjectOptimisticLockingFailureException("gradebook", gradebookId);
        }
        if (book.closed()) {
            throw FinalsProblems.alreadyClosed();
        }
        Roster roster = roster(access.groupId(), access.semesterStart(), access.semesterEnd(), book.endsOn());
        Loaded loaded = load(book, roster.studentIds());
        Reconcile plan = reconcile(loaded.sheet());
        List<ChecklistItemDto> checklist = checklist(loaded, plan, new HashSet<>(columns.findCancelledIn(gradebookId)),
                today());
        if (Boolean.TRUE.equals(request.dryRun())) {
            return new CloseResultDto(false, checklist, plan.opened(), plan.withdrawn().size(), null, null,
                    book.revision(), book.version());
        }
        if (checklist.stream().anyMatch(item -> item.severity() == Severity.BLOCKER)) {
            throw FinalsProblems.closeBlocked(checklist);
        }
        if (!checklist.isEmpty() && !Boolean.TRUE.equals(request.confirmWarnings())) {
            throw FinalsProblems.closeNeedsConfirmation(checklist);
        }
        Instant now = clock.instant();
        plan.open().forEach((studentId, debt) -> store.insertDebt(gradebookId, studentId, debt.reason(),
                debt.grade(), now));
        plan.update().forEach((debtId, debt) -> store.reopenDebt(debtId, debt.reason(), debt.grade(), now));
        plan.withdrawn().forEach(store::withdrawDebt);
        pin(book, access.actor(), now);
        long version = store.close(gradebookId, access.actor(), access.accountId(), now);
        long revision = journalAccess.bumpRevision(gradebookId);
        store.log(gradebookId, CloseAction.CLOSE, access.actor(), access.accountId(), reason,
                json.valueToTree(checklist), plan.opened(), plan.withdrawn().size(), now);
        UUID finalColumn = loaded.sheet().finalColumnId();
        audit.write(gradebookId, AuditOp.CONFIG, access.actor(), access.accountId(), row -> row
                .cell(finalColumn, null, null)
                .change(statement("OPEN", null), statement("CLOSED", plan))
                .reason(reason));
        events.structureChanged(List.of(gradebookId), JournalStructureChanged.Reason.FINALS);
        events.semesterClosed(gradebookId, book.semesterId());
        return new CloseResultDto(true, checklist, plan.opened(), plan.withdrawn().size(), now, access.actor(),
                revision, version);
    }

    /**
     * {@code POST /api/admin/journal/gradebooks/{id}/reopen} with {@code If-Match: <version>}: ADMIN only, with a
     * reason. The debts stay; the next close reconciles them. The formula and control form a close pinned are
     * unpinned.
     *
     * @throws org.springframework.web.ErrorResponseException 409 {@code GRADEBOOK_NOT_CLOSED}, 428 without
     *         {@code If-Match}
     * @throws ObjectOptimisticLockingFailureException 409 for a stale version
     */
    @Transactional
    public ReopenResultDto reopen(UUID gradebookId, String ifMatch, ReopenRequest request) {
        if (!currentUser.require().isAdmin()) {
            throw JournalProblems.notOwner("Відомість відкриває лише адміністратор.");
        }
        GradebookAccess access = journalAccess.resolve(gradebookId);
        String reason = request == null || request.reason() == null || request.reason().isBlank() ? null
                : request.reason().strip();
        if (reason == null) {
            new FieldErrors().add("reason", FinalsProblems.REOPEN_REASON).throwIfAny();
        }
        long expected = FinalsProblems.version(ifMatch);
        journalAccess.lockForWrite(gradebookId);
        BookRow book = book(gradebookId);
        if (book.version() != expected) {
            throw new ObjectOptimisticLockingFailureException("gradebook", gradebookId);
        }
        if (!book.closed()) {
            throw FinalsProblems.notClosed(FinalsProblems.NOT_CLOSED_DETAIL);
        }
        Instant now = clock.instant();
        String actor = access.actor();
        store.unpin(gradebookId);
        long version = store.reopen(gradebookId);
        long revision = journalAccess.bumpRevision(gradebookId);
        store.log(gradebookId, CloseAction.REOPEN, actor, access.accountId(), reason, json.createArrayNode(), 0, 0,
                now);
        UUID finalColumn = columns.findFirstByGradebookIdAndKind(gradebookId, ColumnKind.SEMESTER_FINAL)
                .map(JournalColumn::getId).orElse(null);
        audit.write(gradebookId, AuditOp.CONFIG, actor, access.accountId(), row -> row
                .cell(finalColumn, null, null)
                .change(statement("CLOSED", null), statement("OPEN", null))
                .reason(reason));
        events.structureChanged(List.of(gradebookId), JournalStructureChanged.Reason.FINALS);
        return new ReopenResultDto(false, revision, version);
    }

    // ---- helpers ----

    /** The gradebook's finals' state (one statement). */
    BookRow book(UUID gradebookId) {
        BookRow book = store.books(List.of(gradebookId)).get(gradebookId);
        if (book == null) {
            throw NotFoundException.of("Журнал", gradebookId);
        }
        return book;
    }

    /** The columns, cells and КП configurations of the gradebook (three statements) and its finals. */
    Loaded load(BookRow book, List<UUID> students) {
        List<UUID> ids = List.of(book.gradebookId());
        List<ControlPeriodCalculator.Column> sources = controlPeriods.sources(ids)
                .getOrDefault(book.gradebookId(), List.of());
        List<ControlPeriodGrid.Entry> cells = controlPeriods.cells(ids).getOrDefault(book.gradebookId(), List.of());
        Collection<StoredConfig> configs = controlPeriods.byGradebooks(ids).values();
        return new Loaded(FinalsAssembler.compute(book, sources, cells, configs, students), sources, cells);
    }

    /** The students in the group on the final's date, in roster order, with their names (one statement). */
    Roster roster(UUID groupId, LocalDate from, LocalDate to, LocalDate finalDate) {
        LocalDate start = from == null ? finalDate : from;
        LocalDate end = to == null ? finalDate : to;
        Map<UUID, StudentNameDto> names = new LinkedHashMap<>();
        for (GroupMember member : contingent.members(groupId, start, end)) {
            if (member.covers(finalDate)) {
                names.putIfAbsent(member.student().id(), StudentNameDto.of(member.student()));
            }
        }
        return new Roster(List.copyOf(names.keySet()), List.copyOf(names.values()));
    }

    /** What closing does to the debts: the finals that open one, the open ones that change or are withdrawn. */
    static Reconcile reconcile(Sheet sheet) {
        Map<UUID, DebtRow> existing = sheet.book().debtsByStudent();
        Map<UUID, PlannedDebt> open = new LinkedHashMap<>();
        Map<UUID, PlannedDebt> update = new LinkedHashMap<>();
        List<UUID> withdrawn = new ArrayList<>();
        Set<UUID> debtors = new LinkedHashSet<>();
        sheet.results().forEach((studentId, result) -> {
            JournalDebts.Reason reason = FinalCalculator.debtReason(sheet.rules().control(), result);
            DebtRow debt = existing.get(studentId);
            Integer grade = result.value() == null ? null : result.value().intValue();
            if (reason != null) {
                debtors.add(studentId);
                if (debt == null) {
                    open.put(studentId, new PlannedDebt(reason, grade));
                } else if (debt.status() == JournalDebts.Status.OPEN
                        && (debt.reason() != reason || !Objects.equals(debt.gradeAtClose(), grade))) {
                    update.put(debt.id(), new PlannedDebt(reason, grade));
                }
            } else if (debt != null && debt.status() == JournalDebts.Status.OPEN) {
                withdrawn.add(debt.id());
            }
        });
        return new Reconcile(open, update, withdrawn, List.copyOf(debtors));
    }

    /** The checks before the close: a blocker for missing finals, warnings for the rest (only those that apply). */
    static List<ChecklistItemDto> checklist(Loaded loaded, Reconcile plan, Set<UUID> cancelled, LocalDate today) {
        Sheet sheet = loaded.sheet();
        List<ChecklistItemDto> items = new ArrayList<>();
        List<UUID> missing = students(sheet, JournalFinals.Status.INCOMPLETE);
        if (!missing.isEmpty()) {
            items.add(new ChecklistItemDto(FINALS_MISSING, Severity.BLOCKER, missing.size(),
                    "Немає підсумкової в %d студентів: бракує оцінок КП чи іспиту. Поставте їх або виставте "
                            .formatted(missing.size()) + "підсумкову вручну з причиною.", missing, List.of()));
        }
        Set<UUID> filled = new HashSet<>();
        loaded.cells().forEach(cell -> filled.add(cell.columnId()));
        List<UUID> unfilled = new ArrayList<>();
        List<UUID> ahead = new ArrayList<>();
        for (ControlPeriodCalculator.Column column : loaded.sources()) {
            if (column.kind() != ColumnKind.LESSON || column.state() != ColumnState.ACTIVE
                    || cancelled.contains(column.id())) {
                continue;
            }
            if (column.date().isAfter(today)) {
                ahead.add(column.id());
            } else if (!filled.contains(column.id())) {
                unfilled.add(column.id());
            }
        }
        if (!unfilled.isEmpty()) {
            items.add(new ChecklistItemDto(UNFILLED_PAIRS, Severity.WARNING, unfilled.size(),
                    "Пар без жодного запису: %d.".formatted(unfilled.size()), List.of(), unfilled));
        }
        if (!ahead.isEmpty()) {
            items.add(new ChecklistItemDto(PAIRS_AHEAD, Severity.WARNING, ahead.size(),
                    "Попереду ще пар за розкладом: %d. Після закриття оцінки за них не поставити."
                            .formatted(ahead.size()), List.of(), ahead));
        }
        List<UUID> overridden = students(sheet, JournalFinals.Status.OVERRIDDEN);
        if (!overridden.isEmpty()) {
            items.add(new ChecklistItemDto(OVERRIDES, Severity.WARNING, overridden.size(),
                    "Підсумкову виставлено вручну: %d студентам.".formatted(overridden.size()), overridden,
                    List.of()));
        }
        if (!plan.debtors().isEmpty()) {
            items.add(new ChecklistItemDto(DEBTS, Severity.WARNING, plan.debtors().size(),
                    "Академічних боргів після закриття: %d.".formatted(plan.debtors().size()), plan.debtors(),
                    List.of()));
        }
        return items;
    }

    private static List<UUID> students(Sheet sheet, JournalFinals.Status status) {
        List<UUID> found = new ArrayList<>();
        sheet.results().forEach((studentId, result) -> {
            if (result.status() == status) {
                found.add(studentId);
            }
        });
        return found;
    }

    /** Pins the formula and the control form the finals were closed with (a reopen unpins them). */
    private void pin(BookRow book, String actor, Instant now) {
        if (book.own() == null) {
            store.saveOwn(book.gradebookId(), book.college().withControlForm(book.control()), "ROW", actor, now);
        } else if (book.own().controlForm() == null) {
            store.saveOwn(book.gradebookId(), book.own().withControlForm(book.control()), "CONTROL", actor, now);
        }
    }

    private ObjectNode statement(String state, Reconcile plan) {
        ObjectNode node = json.createObjectNode().put("statement", state);
        if (plan != null) {
            node.put("debtsOpened", plan.opened()).put("debtsWithdrawn", plan.withdrawn().size());
        }
        return node;
    }

    private LocalDate today() {
        return clock.instant().atZone(TimeConfig.KYIV).toLocalDate();
    }

    /** The gradebook's sources and cells as read, with its finals. */
    record Loaded(Sheet sheet, List<ControlPeriodCalculator.Column> sources, List<ControlPeriodGrid.Entry> cells) {
    }

    /** The roster on the final's date. */
    record Roster(List<UUID> studentIds, List<StudentNameDto> names) {
    }

    /** A debt the close opens or updates. */
    record PlannedDebt(JournalDebts.Reason reason, Integer grade) {
    }

    /**
     * What the close does to the debts.
     *
     * @param open      new debts by student
     * @param update    open debts whose reason or grade changes, by debt id
     * @param withdrawn open debts whose final is now satisfactory
     * @param debtors   every student with an unsatisfactory final after the close
     */
    record Reconcile(Map<UUID, PlannedDebt> open, Map<UUID, PlannedDebt> update, List<UUID> withdrawn,
                     List<UUID> debtors) {

        int opened() {
            return open.size();
        }
    }
}
