package ua.vtc.rozklad.core.journal.internal.sheets;

import java.time.Clock;
import java.time.LocalDate;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.function.Function;
import java.util.stream.Collectors;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;
import ua.vtc.rozklad.core.contingent.ContingentQueries;
import ua.vtc.rozklad.core.contingent.GroupMember;
import ua.vtc.rozklad.core.contingent.StudentRef;
import ua.vtc.rozklad.core.contingent.SubgroupSpan;
import ua.vtc.rozklad.core.contingent.Subgroups;
import ua.vtc.rozklad.core.journal.ColumnKind;
import ua.vtc.rozklad.core.journal.ColumnState;
import ua.vtc.rozklad.core.journal.EntrySource;
import ua.vtc.rozklad.core.journal.JournalColumn;
import ua.vtc.rozklad.core.journal.JournalColumnRepository;
import ua.vtc.rozklad.core.journal.JournalEntry;
import ua.vtc.rozklad.core.journal.JournalEntryRepository;
import ua.vtc.rozklad.core.journal.JournalMark;
import ua.vtc.rozklad.core.journal.JournalMarkRepository;
import ua.vtc.rozklad.core.journal.SheetsColumnAdvisor;
import ua.vtc.rozklad.core.journal.internal.EntryBatchService;
import ua.vtc.rozklad.core.journal.internal.GradebookAccess;
import ua.vtc.rozklad.core.journal.internal.GradebookDtos.EntryBatchRequest;
import ua.vtc.rozklad.core.journal.internal.GradebookDtos.EntryBatchResponse;
import ua.vtc.rozklad.core.journal.internal.GradebookDtos.EntryOp;
import ua.vtc.rozklad.core.journal.internal.GradebookDtos.EntryOpResult;
import ua.vtc.rozklad.core.journal.internal.GradebookDtos.OpStatus;
import ua.vtc.rozklad.core.journal.internal.JournalAccess;
import ua.vtc.rozklad.core.journal.internal.sheets.ColumnAligner.Placement;
import ua.vtc.rozklad.core.journal.internal.sheets.ColumnAligner.Status;
import ua.vtc.rozklad.core.journal.internal.sheets.MigrationModel.Target;
import ua.vtc.rozklad.core.journal.internal.sheets.MigrationPlanner.Analysis;
import ua.vtc.rozklad.core.journal.internal.sheets.MigrationPlanner.Cell;
import ua.vtc.rozklad.core.journal.internal.sheets.MigrationPlanner.CellPlan;
import ua.vtc.rozklad.core.journal.internal.sheets.MigrationPlanner.Context;
import ua.vtc.rozklad.core.journal.internal.sheets.MigrationPlanner.Existing;
import ua.vtc.rozklad.core.journal.internal.sheets.SheetImportStore.Before;
import ua.vtc.rozklad.core.journal.internal.sheets.SheetImportStore.UndoCell;
import ua.vtc.rozklad.core.journal.internal.sheets.SheetMigrationDtos.AiDto;
import ua.vtc.rozklad.core.journal.internal.sheets.SheetMigrationDtos.ApplyRequest;
import ua.vtc.rozklad.core.journal.internal.sheets.SheetMigrationDtos.ApplyResultDto;
import ua.vtc.rozklad.core.journal.internal.sheets.SheetMigrationDtos.CellDto;
import ua.vtc.rozklad.core.journal.internal.sheets.SheetMigrationDtos.ColumnDto;
import ua.vtc.rozklad.core.journal.internal.sheets.SheetMigrationDtos.ColumnOverride;
import ua.vtc.rozklad.core.journal.internal.sheets.SheetMigrationDtos.ImportDto;
import ua.vtc.rozklad.core.journal.internal.sheets.SheetMigrationDtos.PreviewDto;
import ua.vtc.rozklad.core.journal.internal.sheets.SheetMigrationDtos.RejectedDto;
import ua.vtc.rozklad.core.journal.internal.sheets.SheetMigrationDtos.RosterStudentDto;
import ua.vtc.rozklad.core.journal.internal.sheets.SheetMigrationDtos.StudentOverride;
import ua.vtc.rozklad.core.journal.internal.sheets.SheetMigrationDtos.StudentRowDto;
import ua.vtc.rozklad.core.journal.internal.sheets.SheetMigrationDtos.SummaryDto;
import ua.vtc.rozklad.core.journal.internal.sheets.SheetMigrationDtos.TargetDto;
import ua.vtc.rozklad.core.journal.internal.sheets.SheetMigrationDtos.UndoResultDto;
import ua.vtc.rozklad.core.journal.internal.sheets.StudentMatcher.Level;
import ua.vtc.rozklad.core.journal.internal.sheets.StudentMatcher.Match;
import ua.vtc.rozklad.core.shared.domain.Ids;
import ua.vtc.rozklad.core.shared.error.FieldErrors;

/**
 * The Sheets journal migration (A-01): {@code preview} reads the uploaded file, places its columns on the
 * gradebook (rules, then the timetable, then the AI for what is left) and matches its students; {@code apply}
 * writes the cells as one batch of the journal (source {@code IMPORT}, every cell audited) and keeps what is needed
 * to {@code undo} the whole import as one step. Only the gradebook's owner or ADMIN migrates.
 *
 * <p>The file lives only in memory ({@link MigrationSessions}); the AI sees masked headers, the lessons and simple
 * per-column statistics, never a student row. Every preview and apply logs one metrics line without names or values.
 */
@Service
public class SheetMigrationService {

    static final String DEFAULT_REASON = "Перенесено з Google Sheets";
    static final String UNDO_REASON = "Скасовано перенесення з Google Sheets";
    static final String REASON_REQUIRED = "Адміністратор вказує причину зміни журналу.";
    /** Cells of one import; a semester of one group is a few thousand. */
    static final int MAX_CELLS = 20_000;
    private static final Logger log = LoggerFactory.getLogger(SheetMigrationService.class);
    private static final DateTimeFormatter DAY = DateTimeFormatter.ofPattern("dd.MM");

    private final SheetsWorkbookReader reader;
    private final JournalAccess journalAccess;
    private final JournalColumnRepository columns;
    private final JournalEntryRepository entries;
    private final JournalMarkRepository marks;
    private final ContingentQueries contingent;
    private final EntryBatchService batches;
    private final SheetImportStore store;
    private final ObjectProvider<SheetsColumnAdvisor> advisors;
    private final TransactionTemplate readOnly;
    private final Clock clock;
    private final MigrationSessions<State> sessions;

    @SuppressWarnings("java:S107") // перенесення читає журнал, контингент і пише через пакет журналу
    SheetMigrationService(SheetsWorkbookReader reader, JournalAccess journalAccess, JournalColumnRepository columns,
                          JournalEntryRepository entries, JournalMarkRepository marks, ContingentQueries contingent,
                          EntryBatchService batches, SheetImportStore store,
                          ObjectProvider<SheetsColumnAdvisor> advisors, PlatformTransactionManager transactions,
                          Clock clock) {
        this.reader = reader;
        this.journalAccess = journalAccess;
        this.columns = columns;
        this.entries = entries;
        this.marks = marks;
        this.contingent = contingent;
        this.batches = batches;
        this.store = store;
        this.advisors = advisors;
        this.readOnly = new TransactionTemplate(transactions);
        this.readOnly.setReadOnly(true);
        this.clock = clock;
        this.sessions = new MigrationSessions<>(clock);
    }

    /** What a preview keeps until the apply. */
    record State(UUID gradebookId, long revision, String fileName, List<String> sheets, Analysis analysis,
                 AiDto ai) {
    }

    /**
     * {@code POST /api/me/journal/gradebooks/{id}/migration/preview}. Not transactional: the AI call waits outside
     * any transaction; the gradebook is read in a short read-only one.
     */
    public PreviewDto preview(UUID gradebookId, byte[] content, String fileName, String sheetName, UUID accountId) {
        long started = System.nanoTime();
        Loaded loaded = Objects.requireNonNull(readOnly.execute(status -> load(gradebookId)));
        SheetsWorkbook workbook = reader.read(content);
        Analysis analysis = MigrationPlanner.analyse(workbook, blankToNull(sheetName), loaded.context(),
                ColumnAligner.Mode.WITH_TIMETABLE);
        Advised advised = advise(analysis, loaded.context());
        analysis = analysis.withPlacements(advised.placements());
        AiDto ai = advised.ai();
        List<String> sheets = workbook.sheets().stream().map(SheetsWorkbook.Sheet::name).toList();
        String name = fileName == null || fileName.isBlank() ? null : fileName.strip();
        State state = new State(gradebookId, loaded.access().revision(), name, sheets, analysis, ai);
        UUID suggestionId = sessions.put(accountId, state);
        Map<Integer, UUID> students = MigrationPlanner.defaultStudents(analysis.matches());
        CellPlan plan = MigrationPlanner.cells(analysis, analysis.placements(), students, false, loaded.context());
        log.info("sheets migration preview gradebook={} ms={} metrics={}", gradebookId,
                (System.nanoTime() - started) / 1_000_000,
                MigrationPlanner.metrics(analysis, plan, ai.mode(), ai.asked(), ai.placed()));
        return dto(suggestionId, state, analysis.placements(), statuses(analysis, Map.of()), students, plan,
                loaded.context());
    }

    /** The AI step's outcome and the placements after it. */
    private record Advised(AiDto ai, List<Placement> placements) {
    }

    private Advised advise(Analysis analysis, Context context) {
        SheetsColumnAdvisor advisor = advisors.getIfAvailable();
        SheetsColumnAdvisor.Mode mode = advisor == null ? SheetsColumnAdvisor.Mode.OFF : advisor.mode();
        Optional<SheetsColumnAdvisor.Request> request = MigrationPlanner.adviceRequest(analysis, context);
        if (mode == SheetsColumnAdvisor.Mode.OFF || request.isEmpty()) {
            return new Advised(new AiDto(mode.name(), 0, 0, null, null, List.of()), analysis.placements());
        }
        int asked = request.get().columns().size();
        try {
            SheetsColumnAdvisor.Advice advice = advisor.advise(request.get());
            List<Placement> next = ColumnAligner.withAdvice(analysis.placements(), advice, context.slots());
            int placed = (int) next.stream().filter(p -> p.status() == Status.AI).count();
            return new Advised(new AiDto(advice.demo() ? SheetsColumnAdvisor.Mode.DEMO.name() : mode.name(), asked,
                    placed, null, null, advice.warnings()), next);
        } catch (SheetsColumnAdvisor.AdviceFailedException failed) {
            // правила вже зробили свою частину: решта стовпців лишається нерозпізнаною (DEC-10)
            log.warn("sheets migration AI failed: {}", failed.code());
            return new Advised(new AiDto(mode.name(), asked, 0, failed.code(), failed.getMessage(), List.of()),
                    analysis.placements());
        }
    }

    /** A preview with the teacher's overrides applied, against the gradebook as it is now. */
    private record Prepared(State state, Loaded loaded, List<Placement> placements, Map<Integer, String> overridden,
                            Map<Integer, UUID> students, Map<Integer, String> rowStatus, CellPlan plan) {
    }

    private Prepared prepare(UUID gradebookId, ApplyRequest request, UUID accountId) {
        State state = sessions.get(request.suggestionId(), accountId)
                .filter(s -> s.gradebookId().equals(gradebookId))
                .orElseThrow(SheetsImportException::expired);
        Loaded loaded = load(gradebookId);
        long revision = loaded.access().revision();
        if (revision != request.gradebookRevision() || state.revision() != request.gradebookRevision()) {
            throw SheetsImportException.revisionChanged(revision);
        }
        Map<Integer, String> overridden = new HashMap<>();
        List<Placement> placements = override(state.analysis(), request, loaded.context(), overridden);
        Map<Integer, String> rowStatus = new HashMap<>();
        Map<Integer, UUID> students = students(state.analysis(), request, loaded.context(), rowStatus);
        CellPlan plan = MigrationPlanner.cells(state.analysis(), placements, students,
                Boolean.TRUE.equals(request.overwrite()), loaded.context());
        return new Prepared(state, loaded, placements, overridden, students, rowStatus, plan);
    }

    /**
     * {@code POST …/migration/apply?dryRun=true}: the preview recomputed with the overrides; nothing is written.
     *
     * @throws SheetsImportException 404 expired, 409 revision changed, 422 bad overrides
     */
    @Transactional(readOnly = true)
    public PreviewDto check(UUID gradebookId, ApplyRequest request, UUID accountId) {
        Prepared prepared = prepare(gradebookId, request, accountId);
        return dto(request.suggestionId(), prepared.state(), prepared.placements(),
                statuses(prepared.state().analysis(), prepared.overridden(), prepared.placements()),
                prepared.students(), prepared.plan(), prepared.loaded().context(), prepared.rowStatus());
    }

    /**
     * {@code POST …/migration/apply}: one batch of the journal (source {@code IMPORT}, not atomic: a cell the
     * journal refuses is reported, the others are written), then the import is stored for the undo.
     *
     * @throws SheetsImportException 404 expired, 409 revision changed, 422 bad overrides or nothing to apply
     */
    @Transactional
    public ApplyResultDto apply(UUID gradebookId, ApplyRequest request, UUID accountId) {
        journalAccess.lockForWrite(gradebookId);
        Prepared prepared = prepare(gradebookId, request, accountId);
        GradebookAccess access = prepared.loaded().access();
        String reason = blankToNull(request.reason());
        if (access.writeNeedsReason() && reason == null) {
            new FieldErrors().add("reason", REASON_REQUIRED).throwIfAny();
        }
        State state = prepared.state();
        Analysis analysis = state.analysis();
        Loaded loaded = prepared.loaded();
        List<Placement> placements = prepared.placements();
        Map<Integer, String> overridden = prepared.overridden();
        Map<Integer, UUID> students = prepared.students();
        Map<Integer, String> rowStatus = prepared.rowStatus();
        CellPlan plan = prepared.plan();
        if (plan.writes().isEmpty()) {
            throw SheetsImportException.nothingToApply();
        }
        if (plan.writes().size() > MAX_CELLS) {
            throw SheetsImportException.overrideInvalid(
                    "За один раз можна перенести не більше %d клітинок.".formatted(MAX_CELLS));
        }
        Map<String, JournalEntry> current = currentCells(plan.writes().stream()
                .map(cell -> MigrationPlanner.key(cell.columnId(), cell.studentId())).collect(Collectors.toSet()),
                gradebookId);
        Map<UUID, String> markCodes = markCodes(current.values());
        List<EntryOp> ops = new ArrayList<>(plan.writes().size());
        Map<UUID, Cell> cellByOp = new HashMap<>();
        for (Cell cell : plan.writes()) {
            EntryOp op = new EntryOp();
            op.setOpId(Ids.newId());
            op.setColumnId(cell.columnId());
            op.setStudentId(cell.studentId());
            op.setGrade(cell.grade());
            op.setMarkCode(cell.markCode());
            if (loaded.context().target(cell.columnId()).map(t -> t.kind() == ColumnKind.CONTROL_PERIOD)
                    .orElse(false)) {
                // ручне значення КП журнал приймає лише з причиною
                op.setOverrideReason(DEFAULT_REASON);
            }
            ops.add(op);
            cellByOp.put(op.getOpId(), cell);
        }
        EntryBatchResponse response = batches.apply(gradebookId, new EntryBatchRequest(false, EntrySource.IMPORT,
                reason != null ? reason : DEFAULT_REASON, ops));
        List<UndoCell> undo = new ArrayList<>();
        Map<String, Integer> rejectedCount = new LinkedHashMap<>();
        Map<String, String> rejectedDetail = new HashMap<>();
        int applied = 0;
        for (EntryOpResult result : response.results()) {
            if (result.status() == OpStatus.APPLIED) {
                Cell cell = cellByOp.get(result.opId());
                JournalEntry before = current.get(MigrationPlanner.key(cell.columnId(), cell.studentId()));
                if (result.entry() != null) {
                    undo.add(new UndoCell(cell.columnId(), cell.studentId(), before == null ? null
                            : new Before(before.getGrade(), before.getMarkId() == null ? null
                            : markCodes.get(before.getMarkId()), before.getComment(), before.getLabelId(),
                            before.getOverrideReason(), before.isCommentPublic()), result.entry().version()));
                    applied++;
                }
            } else if (result.problem() != null) {
                rejectedCount.merge(result.problem().code(), 1, Integer::sum);
                rejectedDetail.putIfAbsent(result.problem().code(), result.problem().detail());
            }
        }
        UUID importId = Ids.newId();
        Map<String, Object> metrics = MigrationPlanner.metrics(analysis, plan, state.ai().mode(), state.ai().asked(),
                state.ai().placed());
        metrics.put("applied", applied);
        metrics.put("rejected", rejectedCount);
        metrics.put("overrides", Map.of("columns", overridden.size(), "students", rowStatus.size()));
        store.insert(importId, gradebookId, accountId == null ? new UUID(0, 0) : accountId, access.actor(),
                clock.instant(), response.revision(), undo, metrics);
        sessions.remove(request.suggestionId(), accountId);
        log.info("sheets migration apply gradebook={} import={} metrics={}", gradebookId, importId, metrics);
        List<RejectedDto> rejected = rejectedCount.entrySet().stream()
                .map(e -> new RejectedDto(e.getKey(), rejectedDetail.get(e.getKey()), e.getValue())).toList();
        return new ApplyResultDto(importId, response.revision(), applied, rejected,
                summary(analysis, placements, students, plan, rowStatus));
    }

    /**
     * {@code POST …/migration/imports/{importId}/undo}: every cell of the import back to its value before it, as one
     * atomic batch. A cell changed after the import (its version moved) refuses the whole undo.
     *
     * @throws SheetsImportException 404 unknown or someone else's, 409 already undone or cells changed since
     */
    @Transactional
    public UndoResultDto undo(UUID gradebookId, UUID importId, String requestReason) {
        journalAccess.lockForWrite(gradebookId);
        GradebookAccess access = journalAccess.resolveForManagement(gradebookId);
        String reason = blankToNull(requestReason);
        if (access.writeNeedsReason() && reason == null) {
            new FieldErrors().add("reason", REASON_REQUIRED).throwIfAny();
        }
        SheetImportStore.Stored stored = store.lock(importId, gradebookId)
                .filter(s -> access.writeNeedsReason() || s.accountId().equals(access.accountId()))
                .orElseThrow(SheetsImportException::importNotFound);
        if (stored.undoneAt() != null) {
            throw SheetsImportException.alreadyUndone();
        }
        Map<String, JournalEntry> current = currentCells(stored.cells().stream()
                .map(c -> MigrationPlanner.key(c.columnId(), c.studentId())).collect(Collectors.toSet()), gradebookId);
        int changed = 0;
        for (UndoCell cell : stored.cells()) {
            JournalEntry entry = current.get(MigrationPlanner.key(cell.columnId(), cell.studentId()));
            if (entry == null || entry.getVersion() != cell.afterVersion()) {
                changed++;
            }
        }
        if (changed > 0) {
            throw SheetsImportException.undoConflict(changed);
        }
        long revision = access.revision();
        if (!stored.cells().isEmpty()) {
            List<EntryOp> ops = new ArrayList<>(stored.cells().size());
            for (UndoCell cell : stored.cells()) {
                EntryOp op = new EntryOp();
                op.setOpId(Ids.newId());
                op.setColumnId(cell.columnId());
                op.setStudentId(cell.studentId());
                op.setBaseVersion(cell.afterVersion());
                Before before = cell.before();
                if (before == null) {
                    op.setClear(true);
                } else {
                    op.setGrade(before.grade());
                    op.setMarkCode(before.markCode());
                    op.setComment(before.comment());
                    op.setLabelId(before.labelId());
                    op.setOverrideReason(before.overrideReason());
                    op.setCommentPublic(before.commentPublic());
                }
                ops.add(op);
            }
            revision = batches.apply(gradebookId, new EntryBatchRequest(true, EntrySource.IMPORT,
                    reason != null ? reason : UNDO_REASON, ops)).revision();
        }
        store.markUndone(importId, access.accountId() == null ? new UUID(0, 0) : access.accountId(),
                clock.instant());
        log.info("sheets migration undo gradebook={} import={} cells={}", gradebookId, importId,
                stored.cells().size());
        return new UndoResultDto(importId, revision, stored.cells().size());
    }

    /** {@code GET …/migration/imports}: the gradebook's imports, newest first. */
    @Transactional(readOnly = true)
    public List<ImportDto> imports(UUID gradebookId) {
        GradebookAccess access = journalAccess.resolveForManagement(gradebookId);
        boolean admin = access.writeNeedsReason();
        return store.list(gradebookId).stream()
                .map(s -> new ImportDto(s.id(), s.appliedAt(), s.actor(), s.cellCount(), s.undoneAt(),
                        s.undoneAt() == null && (admin || s.accountId().equals(access.accountId()))))
                .toList();
    }

    // --- loading ------------------------------------------------------------------------------------------

    private record Loaded(GradebookAccess access, Context context) {
    }

    private Loaded load(UUID gradebookId) {
        GradebookAccess access = journalAccess.resolveForManagement(gradebookId);
        List<JournalColumn> all = columns.findAllByGradebookIdOrderBySlotDateAscPositionAscSubgroupNumberAsc(
                gradebookId);
        List<Target> targets = all.stream().map(SheetMigrationService::target).toList();
        List<GroupMember> members = contingent.members(access.groupId(), access.semesterStart(),
                access.semesterEnd());
        Map<UUID, StudentRef> roster = new LinkedHashMap<>();
        members.stream().map(GroupMember::student).sorted(StudentRef.ROSTER_ORDER)
                .forEach(student -> roster.putIfAbsent(student.id(), student));
        Map<UUID, List<GroupMember>> spans = members.stream()
                .collect(Collectors.groupingBy(member -> member.student().id()));
        List<SubgroupSpan> subgroups = contingent.subgroupAssignments(access.semesterId(), access.groupId());
        List<JournalMark> visible = access.teacherId() == null ? marks.findCollege()
                : marks.findVisibleTo(access.teacherId());
        Set<String> markKeys = visible.stream().filter(JournalMark::isActive)
                .map(mark -> mark.getCode().strip().toLowerCase(Locale.ROOT)).collect(Collectors.toSet());
        List<JournalEntry> stored = entries.findAllByGradebookId(gradebookId);
        Map<UUID, String> codes = markCodes(stored);
        Map<String, Existing> existing = new HashMap<>();
        for (JournalEntry entry : stored) {
            String code = entry.getMarkId() == null ? null : codes.get(entry.getMarkId());
            existing.put(MigrationPlanner.key(entry.getColumnId(), entry.getStudentId()),
                    new Existing(entry.getGrade(), code == null ? null : code.strip().toLowerCase(Locale.ROOT),
                            entry.getComment() != null || entry.getLabelId() != null, entry.getVersion()));
        }
        UUID disciplineId = access.disciplineId();
        Context context = new Context(access.groupId(), access.semesterStart(), access.semesterEnd(),
                LocalDate.now(clock), access.scale().scale(), targets, List.copyOf(roster.values()),
                (studentId, date) -> spans.getOrDefault(studentId, List.of()).stream()
                        .anyMatch(span -> span.covers(date)),
                (studentId, date) -> Subgroups.resolve(subgroups, studentId, disciplineId, date),
                markKeys, existing);
        return new Loaded(access, context);
    }

    private static Target target(JournalColumn column) {
        String title = column.getKind() == ColumnKind.LESSON
                ? "%s, %d пара".formatted(column.getSlotDate() == null ? "" : DAY.format(column.getSlotDate()),
                column.getSlotPair() == null ? 0 : column.getSlotPair())
                : column.getShortTitle() != null ? column.getShortTitle() : column.getTitle();
        return new Target(column.getId(), column.getKind(), column.getSubgroupNumber(), column.date(),
                column.getSlotPair(), column.getLessonKind(), title, column.getPosition(),
                column.getState() == ColumnState.ACTIVE);
    }

    private Map<UUID, String> markCodes(java.util.Collection<JournalEntry> cells) {
        Set<UUID> ids = cells.stream().map(JournalEntry::getMarkId).filter(Objects::nonNull)
                .collect(Collectors.toSet());
        if (ids.isEmpty()) {
            return Map.of();
        }
        return marks.findAllById(ids).stream().collect(Collectors.toMap(JournalMark::getId, JournalMark::getCode));
    }

    private Map<String, JournalEntry> currentCells(Set<String> keys, UUID gradebookId) {
        Set<UUID> columnIds = new HashSet<>();
        Set<UUID> studentIds = new HashSet<>();
        for (String key : keys) {
            int colon = key.indexOf(':');
            columnIds.add(UUID.fromString(key.substring(0, colon)));
            studentIds.add(UUID.fromString(key.substring(colon + 1)));
        }
        Map<String, JournalEntry> cells = new HashMap<>();
        if (columnIds.isEmpty()) {
            return cells;
        }
        entries.findAllByColumnIdInAndStudentIdIn(columnIds, studentIds).stream()
                .filter(entry -> entry.getGradebookId().equals(gradebookId))
                .forEach(entry -> cells.put(MigrationPlanner.key(entry.getColumnId(), entry.getStudentId()), entry));
        return cells;
    }

    // --- overrides ----------------------------------------------------------------------------------------

    private static List<Placement> override(Analysis analysis, ApplyRequest request, Context context,
                                            Map<Integer, String> overridden) {
        List<ColumnOverride> changes = request.overrides() == null || request.overrides().columns() == null
                ? List.of() : request.overrides().columns();
        Map<Integer, Placement> byIndex = analysis.placements().stream()
                .collect(Collectors.toMap(Placement::index, Function.identity(), (a, b) -> a, LinkedHashMap::new));
        for (ColumnOverride change : changes) {
            Placement placement = byIndex.get(change.index());
            if (placement == null) {
                throw SheetsImportException.overrideInvalid(
                        "У таблиці немає стовпця з номером %d.".formatted(change.index()));
            }
            if (change.targetColumnId() == null) {
                byIndex.put(change.index(), new Placement(placement.index(), placement.header(), placement.kind(),
                        Status.SKIPPED, null, placement.sheetDate(), null, null, 0, null));
                overridden.put(change.index(), "SKIPPED");
                continue;
            }
            Target target = context.target(change.targetColumnId())
                    .orElseThrow(() -> SheetsImportException.overrideInvalid("Обраного стовпця в журналі немає."));
            ColumnAligner.Kind kind = target.kind() == ColumnKind.LESSON ? ColumnAligner.Kind.LESSON
                    : target.kind() == ColumnKind.CONTROL_PERIOD ? ColumnAligner.Kind.CONTROL_PERIOD
                    : target.kind() == ColumnKind.MODULE ? ColumnAligner.Kind.MODULE
                    : target.kind() == ColumnKind.LAB ? ColumnAligner.Kind.LAB : placement.kind();
            // RULES тут — лише позначка «розміщено»; у відповіді статус MANUAL
            byIndex.put(change.index(), new Placement(placement.index(), placement.header(), kind, Status.RULES,
                    target.id(), placement.sheetDate(), target.date(), target.pair(), 1.0, null));
            overridden.put(change.index(), "MANUAL");
        }
        List<Placement> result = new ArrayList<>(byIndex.values());
        Set<UUID> seen = new HashSet<>();
        for (Placement placement : result) {
            if (placement.placed() && !seen.add(placement.targetColumnId())) {
                throw SheetsImportException.overrideInvalid(
                        "Два стовпці таблиці ведуть в один стовпець журналу: залиште один.");
            }
        }
        return result;
    }

    private static Map<Integer, UUID> students(Analysis analysis, ApplyRequest request, Context context,
                                               Map<Integer, String> rowStatus) {
        Map<Integer, UUID> students = MigrationPlanner.defaultStudents(analysis.matches());
        List<StudentOverride> changes = request.overrides() == null || request.overrides().students() == null
                ? List.of() : request.overrides().students();
        Set<Integer> rows = analysis.matches().stream().map(m -> m.row() + 1).collect(Collectors.toSet());
        Set<UUID> roster = context.roster().stream().map(StudentRef::id).collect(Collectors.toSet());
        for (StudentOverride change : changes) {
            if (!rows.contains(change.row())) {
                throw SheetsImportException.overrideInvalid(
                        "Рядок %d у таблиці не є рядком студента.".formatted(change.row()));
            }
            if (change.studentId() == null) {
                students.remove(change.row());
                rowStatus.put(change.row(), "SKIPPED");
                continue;
            }
            if (!roster.contains(change.studentId())) {
                throw SheetsImportException.overrideInvalid("Обраного студента немає в цьому журналі.");
            }
            students.put(change.row(), change.studentId());
            rowStatus.put(change.row(), "MANUAL");
        }
        Map<UUID, Integer> seen = new HashMap<>();
        for (Map.Entry<Integer, UUID> entry : students.entrySet()) {
            Integer other = seen.putIfAbsent(entry.getValue(), entry.getKey());
            if (other != null && (rowStatus.containsKey(entry.getKey()) || rowStatus.containsKey(other))) {
                throw SheetsImportException.overrideInvalid(("Рядки %d і %d вказують на одного студента: залиште "
                        + "один.").formatted(Math.min(other, entry.getKey()), Math.max(other, entry.getKey())));
            }
        }
        return students;
    }

    // --- DTOs ---------------------------------------------------------------------------------------------

    private static Map<Integer, String> statuses(Analysis analysis, Map<Integer, String> overridden) {
        return statuses(analysis, overridden, analysis.placements());
    }

    private static Map<Integer, String> statuses(Analysis analysis, Map<Integer, String> overridden,
                                                 List<Placement> placements) {
        Map<Integer, String> statuses = new HashMap<>();
        placements.forEach(p -> statuses.put(p.index(), overridden.getOrDefault(p.index(), p.status().name())));
        return statuses;
    }

    private PreviewDto dto(UUID suggestionId, State state, List<Placement> placements, Map<Integer, String> statuses,
                           Map<Integer, UUID> students, CellPlan plan, Context context) {
        return dto(suggestionId, state, placements, statuses, students, plan, context, Map.of());
    }

    private PreviewDto dto(UUID suggestionId, State state, List<Placement> placements, Map<Integer, String> statuses,
                           Map<Integer, UUID> students, CellPlan plan, Context context,
                           Map<Integer, String> rowStatus) {
        Analysis analysis = state.analysis();
        Map<Integer, Long> writesByColumn = plan.writes().stream()
                .collect(Collectors.groupingBy(Cell::index, Collectors.counting()));
        List<ColumnDto> columnDtos = placements.stream()
                .map(p -> new ColumnDto(p.index(), letter(p.index()), p.header(), p.kind().name(),
                        statuses.getOrDefault(p.index(), p.status().name()), p.targetColumnId(), p.sheetDate(),
                        p.date(), p.pair(), round(p.confidence()), p.note(),
                        analysis.stats().getOrDefault(p.index(), new ColumnAligner.Stats(0, 0)).filled(),
                        writesByColumn.getOrDefault(p.index(), 0L).intValue()))
                .toList();
        List<StudentRowDto> rows = analysis.matches().stream()
                .map(m -> studentRow(m, students, rowStatus))
                .toList();
        List<TargetDto> targets = context.targets().stream()
                .sorted(Target.ORDER)
                .map(t -> new TargetDto(t.id(), t.kind().name(), t.subgroup(), t.date(), t.pair(),
                        t.lessonKind() == null ? null : t.lessonKind().name(), t.title(), t.writable()))
                .toList();
        List<RosterStudentDto> roster = context.roster().stream()
                .map(s -> new RosterStudentDto(s.id(), StudentMatcher.full(s))).toList();
        List<CellDto> cells = new ArrayList<>();
        Set<Integer> placedColumns = placements.stream().filter(Placement::placed).map(Placement::index)
                .collect(Collectors.toSet());
        for (SheetLayout.StudentRow row : analysis.layout().rows()) {
            for (int index : placedColumns.stream().sorted().toList()) {
                String value = analysis.sheet().cell(row.row(), index);
                if (value.isEmpty()) {
                    continue;
                }
                MigrationPlanner.CellState cellState = plan.states().get(MigrationPlanner.stateKey(row.row() + 1,
                        index));
                cells.add(new CellDto(row.row() + 1, index, value,
                        (cellState == null ? MigrationPlanner.CellState.SKIPPED : cellState).name()));
            }
        }
        List<String> warnings = new ArrayList<>();
        long unresolved = columnDtos.stream().filter(c -> "UNRESOLVED".equals(c.status())).count();
        if (unresolved > 0) {
            warnings.add("Нерозпізнаних стовпців: %d. Оберіть для них пару або залиште поза перенесенням."
                    .formatted(unresolved));
        }
        long toConfirm = rows.stream().filter(StudentRowDto::needsConfirmation).count();
        if (toConfirm > 0) {
            warnings.add("Студентів, яких треба підтвердити: %d.".formatted(toConfirm));
        }
        return new PreviewDto(suggestionId, state.revision(), state.fileName(), analysis.layout().sheetName(),
                state.sheets(), analysis.layout().headerRow() + 1, columnDtos, rows, targets, roster, cells,
                summary(analysis, placements, students, plan, rowStatus), state.ai(), warnings);
    }

    private static StudentRowDto studentRow(Match match, Map<Integer, UUID> students, Map<Integer, String> rowStatus) {
        int row = match.row() + 1;
        String status = rowStatus.get(row);
        UUID studentId = students.containsKey(row) ? students.get(row)
                : match.level() == Level.FUZZY && status == null ? match.studentId() : null;
        boolean confirm = status == null && match.mergedInto() == null && match.level() == Level.FUZZY;
        return new StudentRowDto(row, match.name(), status != null ? status : match.level().name(), studentId,
                match.candidates(), round(match.similarity()),
                match.mergedInto() == null ? null : match.mergedInto() + 1, confirm);
    }

    private static SummaryDto summary(Analysis analysis, List<Placement> placements, Map<Integer, UUID> students,
                                      CellPlan plan, Map<Integer, String> rowStatus) {
        Map<String, Integer> skipped = new LinkedHashMap<>();
        plan.skipped().forEach((reason, count) -> skipped.put(reason.name(), count));
        int placed = (int) placements.stream().filter(Placement::placed).count();
        int unresolved = (int) placements.stream().filter(p -> p.status() == Status.UNRESOLVED).count();
        int toConfirm = (int) analysis.matches().stream()
                .filter(m -> m.level() == Level.FUZZY && m.mergedInto() == null && !rowStatus.containsKey(m.row() + 1))
                .count();
        int unmatched = (int) analysis.matches().stream()
                .filter(m -> m.mergedInto() == null && !students.containsKey(m.row() + 1)
                        && m.level() != Level.FUZZY && !"SKIPPED".equals(rowStatus.get(m.row() + 1)))
                .count();
        return new SummaryDto(plan.writes().size(), plan.grades(), plan.marks(), plan.overwrites(), skipped, placed,
                unresolved, students.size(), toConfirm, unmatched);
    }

    /** «A», «Z», «AA». */
    static String letter(int index) {
        StringBuilder letters = new StringBuilder();
        int n = index + 1;
        while (n > 0) {
            int rest = (n - 1) % 26;
            letters.insert(0, (char) ('A' + rest));
            n = (n - 1) / 26;
        }
        return letters.toString();
    }

    private static double round(double value) {
        return Math.round(value * 100) / 100.0;
    }

    private static String blankToNull(String value) {
        return value == null || value.isBlank() ? null : value.strip();
    }

    int sessionCount() {
        return sessions.size();
    }
}
