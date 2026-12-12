package ua.vtc.rozklad.core.journal.internal;

import java.time.Clock;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Comparator;
import java.util.EnumSet;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.TreeSet;
import java.util.UUID;
import java.util.function.Function;
import java.util.stream.Collectors;
import org.springframework.orm.ObjectOptimisticLockingFailureException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.JsonNodeFactory;
import tools.jackson.databind.node.ObjectNode;
import ua.vtc.rozklad.core.contingent.ContingentQueries;
import ua.vtc.rozklad.core.contingent.GroupMember;
import ua.vtc.rozklad.core.contingent.SubgroupSpan;
import ua.vtc.rozklad.core.journal.AuditOp;
import ua.vtc.rozklad.core.journal.ColumnKind;
import ua.vtc.rozklad.core.journal.ColumnState;
import ua.vtc.rozklad.core.journal.ControlPeriodValue;
import ua.vtc.rozklad.core.journal.ControlPeriods;
import ua.vtc.rozklad.core.journal.EntrySource;
import ua.vtc.rozklad.core.journal.GradeScale;
import ua.vtc.rozklad.core.journal.JournalChangeSource;
import ua.vtc.rozklad.core.journal.JournalColumn;
import ua.vtc.rozklad.core.journal.JournalColumnRepository;
import ua.vtc.rozklad.core.journal.JournalEntry;
import ua.vtc.rozklad.core.journal.JournalEntryRepository;
import ua.vtc.rozklad.core.journal.JournalMark;
import ua.vtc.rozklad.core.journal.JournalMarkRepository;
import ua.vtc.rozklad.core.journal.internal.ControlPeriodDtos.ComputationDto;
import ua.vtc.rozklad.core.journal.internal.ControlPeriodDtos.ComputationRequest;
import ua.vtc.rozklad.core.journal.internal.ControlPeriodDtos.OverrideChange;
import ua.vtc.rozklad.core.journal.internal.ControlPeriodDtos.OverrideDto;
import ua.vtc.rozklad.core.journal.internal.ControlPeriodDtos.SkippedDto;
import ua.vtc.rozklad.core.journal.internal.ControlPeriodDtos.SourceColumnDto;
import ua.vtc.rozklad.core.journal.internal.ControlPeriodDtos.SourceMark;
import ua.vtc.rozklad.core.journal.internal.ControlPeriodDtos.StudentComputationDto;
import ua.vtc.rozklad.core.journal.internal.ControlPeriodDtos.UsedDto;
import ua.vtc.rozklad.core.journal.internal.JournalAudit.CellChange;
import ua.vtc.rozklad.core.journal.internal.JournalAudit.CellValues;
import ua.vtc.rozklad.core.journal.internal.JournalTime.Now;
import ua.vtc.rozklad.core.journal.internal.controlperiod.ControlPeriodCalculator;
import ua.vtc.rozklad.core.journal.internal.controlperiod.ControlPeriodCalculator.Column;
import ua.vtc.rozklad.core.journal.internal.controlperiod.ControlPeriodCalculator.Result;
import ua.vtc.rozklad.core.journal.internal.controlperiod.ControlPeriodGrid;
import ua.vtc.rozklad.core.journal.internal.controlperiod.ControlPeriodGrid.Computed;
import ua.vtc.rozklad.core.journal.internal.controlperiod.ControlPeriodGrid.Entry;
import ua.vtc.rozklad.core.journal.internal.controlperiod.ControlPeriodGrid.StoredConfigView;
import ua.vtc.rozklad.core.journal.internal.controlperiod.ControlPeriodSettings;
import ua.vtc.rozklad.core.journal.internal.controlperiod.ControlPeriodStore;
import ua.vtc.rozklad.core.journal.internal.controlperiod.ControlPeriodStore.StoredConfig;
import ua.vtc.rozklad.core.journal.internal.controlperiod.SourceMode;
import ua.vtc.rozklad.core.shared.error.BusinessRuleException;
import ua.vtc.rozklad.core.shared.error.FieldErrors;
import ua.vtc.rozklad.core.shared.error.NotFoundException;

/**
 * How a control period (КП) column is computed (J-01): {@code GET/PUT /api/me/journal/columns/{cid}/computation}
 * and the {@link ControlPeriods} facade for later readers. Every reader of the gradebook who sees the column reads
 * the computation with each student's breakdown; the owner and ADMIN (with a reason) change the configuration —
 * mode, kinds, ticks, rounding, decimals, minimum of grades — and the students' hand-set values, each with a reason
 * (422 {@code OVERRIDE_REASON_REQUIRED} without one). The configuration's {@code version} and each КП cell's
 * {@code baseVersion} are optimistic locks (409). A detached КП (its calendar period is gone) and a hidden one are
 * read-only. The configuration change is audited as CONFIG, every override as a cell change; one revision per PUT.
 */
@Service
public class ControlPeriodService implements ControlPeriods {

    /** 422: the column is not a control period. */
    public static final String NOT_CONTROL_PERIOD = "COLUMN_NOT_CONTROL_PERIOD";
    /** 422: a hand-set КП value needs a reason. */
    public static final String OVERRIDE_REASON_REQUIRED = "OVERRIDE_REASON_REQUIRED";

    static final String NOT_CONTROL_PERIOD_DETAIL = "Розрахунок є лише в стовпця контрольного періоду.";
    static final String DETACHED = "Контрольного періоду вже немає в календарі: стовпець лише для перегляду.";
    static final String HIDDEN = "Стовпець приховано: покажіть його, щоб змінити розрахунок.";
    static final String REASON_REQUIRED = "Вкажіть причину ручного значення КП.";
    static final String KINDS_NO_CONTROL_PERIOD = "КП не рахує інші контрольні періоди.";
    static final String NOTHING_TO_COUNT = "Позначте хоча б один стовпець або вид стовпців, які рахує КП.";
    static final String EXPLICIT_EMPTY = "Позначте хоча б один стовпець: КП рахує лише позначені.";
    static final String UNKNOWN_SOURCE = "Такого стовпця в журналі немає.";
    static final String SOURCE_CONTROL_PERIOD = "Стовпець контрольного періоду не може бути джерелом КП.";
    static final String KINDS_NO_FINAL = "КП не рахує підсумкову та іспит.";
    static final String SOURCE_FINAL = "Підсумкова та іспит не можуть бути джерелом КП.";
    static final String DUPLICATE_SOURCE = "Стовпець позначено двічі.";
    static final String DUPLICATE_STUDENT = "Ручне значення студента вказано двічі.";
    static final String NOT_IN_GRADEBOOK = "Студент не навчається в групі на дату цього КП.";

    private final JournalAccess journalAccess;
    private final JournalTime time;
    private final JournalProperties properties;
    private final JournalColumnRepository columns;
    private final JournalEntryRepository entries;
    private final JournalMarkRepository marks;
    private final ControlPeriodStore store;
    private final ContingentQueries contingent;
    private final JournalAudit audit;
    private final JournalEvents events;
    private final Clock clock;

    @SuppressWarnings("java:S107") // розрахунок КП читає журнал, контингент, аудит і події
    ControlPeriodService(JournalAccess journalAccess, JournalTime time, JournalProperties properties,
                         JournalColumnRepository columns, JournalEntryRepository entries,
                         JournalMarkRepository marks, ControlPeriodStore store, ContingentQueries contingent,
                         JournalAudit audit, JournalEvents events, Clock clock) {
        this.journalAccess = journalAccess;
        this.time = time;
        this.properties = properties;
        this.columns = columns;
        this.entries = entries;
        this.marks = marks;
        this.store = store;
        this.contingent = contingent;
        this.audit = audit;
        this.events = events;
        this.clock = clock;
    }

    /**
     * {@code GET /api/me/journal/columns/{columnId}/computation}.
     *
     * @throws NotFoundException 404 for an unknown column or one the caller does not see
     * @throws BusinessRuleException 422 {@code COLUMN_NOT_CONTROL_PERIOD}
     */
    @Transactional(readOnly = true)
    public ComputationDto computation(UUID columnId) {
        JournalColumn column = findColumn(columnId);
        GradebookAccess access = journalAccess.resolve(column.getGradebookId());
        requireVisible(access, column);
        requireControlPeriod(column);
        return read(access, column);
    }

    /**
     * {@code PUT /api/me/journal/columns/{columnId}/computation}: the configuration as a whole and some students'
     * hand-set values; nothing is saved when anything is wrong.
     *
     * @throws ObjectOptimisticLockingFailureException 409 for a stale configuration or КП cell
     * @throws BusinessRuleException 422 {@code OVERRIDE_REASON_REQUIRED}, {@code GRADE_OUT_OF_SCALE},
     *         {@code STUDENT_NOT_IN_GRADEBOOK}, {@code COLUMN_ORPHANED} (detached), {@code COLUMN_HIDDEN}
     */
    @Transactional
    public ComputationDto update(UUID columnId, ComputationRequest request) {
        JournalColumn column = findColumn(columnId);
        GradebookAccess access = journalAccess.resolveForManagement(column.getGradebookId());
        requireVisible(access, column);
        requireControlPeriod(column);
        String reason = EntryBatchService.requireReason(access, request.reason());
        GradeScale scale = journalAccess.lockForCells(access.gradebookId()).scale();
        requireWritable(access, column);
        StoredConfig config = store.byColumns(List.of(columnId)).get(columnId);
        if (config == null) {
            throw NotFoundException.of("Стовпець", columnId);
        }
        if (request.version() != config.version()) {
            throw new ObjectOptimisticLockingFailureException(JournalColumn.class, columnId);
        }
        Map<UUID, JournalColumn> gradebookColumns = columns
                .findAllByGradebookIdOrderBySlotDateAscPositionAscSubgroupNumberAsc(access.gradebookId()).stream()
                .collect(Collectors.toMap(JournalColumn::getId, Function.identity()));
        ControlPeriodSettings settings = settings(request, config, gradebookColumns, columnId);
        List<OverrideChange> overrides = request.overrides() == null ? List.of() : request.overrides();
        Overrides planned = planOverrides(access, column, overrides, scale);

        boolean changed = false;
        if (!sameSettings(config.settings(), settings)) {
            if (store.updateSettings(columnId, config.version(), settings, clock.instant()).isEmpty()) {
                throw new ObjectOptimisticLockingFailureException(JournalColumn.class, columnId);
            }
            ObjectNode before = snapshot(config.settings());
            ObjectNode after = snapshot(settings);
            audit.write(access.gradebookId(), AuditOp.CONFIG, access.actor(), access.accountId(), row -> row
                    .cell(columnId, null, null).change(before, after).reason(reason));
            changed = true;
        }
        Set<UUID> changedStudents = writeOverrides(access, column, overrides, planned, reason);
        if (changed || !changedStudents.isEmpty()) {
            entries.flush();
            long revision = journalAccess.bumpRevision(access.gradebookId());
            events.entriesChanged(access, revision, List.of(columnId), changedStudents, JournalChangeSource.COLUMN);
        }
        return read(access, column);
    }

    /** {@inheritDoc} Three statements whatever the number of gradebooks: configurations, columns, cells. */
    @Override
    @Transactional(readOnly = true)
    public Map<UUID, List<ControlPeriodValue>> valuesOf(Collection<UUID> gradebookIds) {
        Set<UUID> ids = new LinkedHashSet<>(gradebookIds);
        Map<UUID, StoredConfig> configs = store.byGradebooks(ids);
        if (configs.isEmpty()) {
            return Map.of();
        }
        Set<UUID> withPeriods = configs.values().stream().map(StoredConfig::gradebookId)
                .collect(Collectors.toCollection(TreeSet::new));
        Map<UUID, List<Column>> sources = store.sources(withPeriods);
        Map<UUID, List<Entry>> cells = store.cells(withPeriods);
        Map<UUID, List<ControlPeriodValue>> values = new LinkedHashMap<>();
        for (UUID gradebookId : withPeriods) {
            List<StoredConfig> ofBook = configs.values().stream()
                    .filter(config -> config.gradebookId().equals(gradebookId))
                    .sorted(Comparator.comparing((StoredConfig config) -> config.settings().endsOn())
                            .thenComparingInt(StoredConfig::number))
                    .toList();
            Map<UUID, Computed> computed = ControlPeriodGrid.compute(ofBook.stream().map(StoredConfigView::of)
                    .toList(), sources.getOrDefault(gradebookId, List.of()),
                    cells.getOrDefault(gradebookId, List.of()), null);
            List<ControlPeriodValue> list = new ArrayList<>();
            for (StoredConfig config : ofBook) {
                computed.get(config.columnId()).results().forEach((studentId, result) -> list.add(
                        new ControlPeriodValue(gradebookId, config.columnId(), config.number(),
                                config.settings().endsOn(), studentId, result.value(), result.status(),
                                config.detached())));
            }
            values.put(gradebookId, List.copyOf(list));
        }
        return values;
    }

    private ComputationDto read(GradebookAccess access, JournalColumn column) {
        UUID columnId = column.getId();
        StoredConfig config = store.byColumns(List.of(columnId)).get(columnId);
        if (config == null) {
            throw NotFoundException.of("Стовпець", columnId);
        }
        List<JournalColumn> all = columns
                .findAllByGradebookIdOrderBySlotDateAscPositionAscSubgroupNumberAsc(access.gradebookId()).stream()
                .sorted(Comparator.comparing(JournalColumn::date).thenComparingInt(JournalColumn::getPosition)
                        .thenComparingInt(JournalColumn::getSubgroupNumber))
                .toList();
        List<Column> sources = all.stream().map(ControlPeriodService::source).toList();
        List<Entry> cells = store.cells(List.of(access.gradebookId())).getOrDefault(access.gradebookId(),
                List.of());
        List<GroupMember> members = contingent.members(access.groupId(), access.semesterStart(),
                access.semesterEnd());
        Set<UUID> studentIds = members.stream().map(member -> member.student().id())
                .collect(Collectors.toCollection(LinkedHashSet::new));
        Computed computed = ControlPeriodGrid.compute(List.of(StoredConfigView.of(config)), sources, cells,
                studentIds).get(columnId);

        boolean editable = access.manages() && writableReason(access, column) == null;
        List<UUID> overridable = editable ? overridable(access, column, members) : List.of();
        Map<UUID, JournalEntry> ownCells = new HashMap<>();
        entries.findAllByColumnId(columnId).forEach(entry -> ownCells.put(entry.getStudentId(), entry));

        List<SourceColumnDto> sourceDtos = all.stream()
                .filter(candidate -> !candidate.getId().equals(columnId))
                .filter(candidate -> access.sees(candidate))
                .filter(candidate -> candidate.getState() != ColumnState.HIDDEN || access.manages())
                .map(candidate -> new SourceColumnDto(candidate.getId(), candidate.getKind(), candidate.getState(),
                        candidate.date(), candidate.getSlotPair(), candidate.getTitle(), candidate.getShortTitle(),
                        candidate.isCountsInAverage(), computed.sources().includes(candidate.getId()),
                        computed.sources().excluded().get(candidate.getId()),
                        config.settings().marked().get(candidate.getId())))
                .toList();
        List<StudentComputationDto> students = new ArrayList<>();
        computed.results().forEach((studentId, result) -> students.add(student(studentId, result,
                ownCells.get(studentId))));
        // ручне значення без середнього (немає оцінок) теж показуємо: воно вже в результатах
        ControlPeriodSettings settings = config.settings();
        return new ComputationDto(columnId, access.gradebookId(), config.number(),
                ControlPeriodSync.TITLE.formatted(config.number()), config.periodTitle(), settings.startsOn(),
                settings.endsOn(), config.detached(), settings.mode(),
                settings.includeKinds().stream().sorted().toList(), settings.rounding(), settings.decimals(),
                settings.minGrades(), access.scale().scale(), editable, access.writeNeedsReason(), overridable,
                config.version(), sourceDtos, students);
    }

    private static StudentComputationDto student(UUID studentId, Result result, JournalEntry cell) {
        OverrideDto override = result.overridden() ? new OverrideDto(result.value().intValueExact(),
                result.overrideReason()) : null;
        return new StudentComputationDto(studentId, result.status(), result.value(), result.computed(),
                result.average(), result.used().stream().map(used -> new UsedDto(used.columnId(), used.value()))
                .toList(), result.skipped().stream().map(skip -> new SkippedDto(skip.columnId(), skip.reason()))
                .toList(), override, cell == null ? null : cell.getId(), cell == null ? null : cell.getVersion());
    }

    /** The students present on the КП's date whose value the caller may set (an owner of some subgroups: theirs). */
    private List<UUID> overridable(GradebookAccess access, JournalColumn column, List<GroupMember> members) {
        Set<Integer> limit = access.writeSubgroups(column);
        List<SubgroupSpan> subgroups = limit.isEmpty() ? List.of()
                : contingent.subgroupAssignments(access.semesterId(), access.groupId());
        return members.stream().filter(member -> member.covers(column.date()))
                .map(member -> member.student().id())
                .filter(studentId -> CellRules.inOwnSubgroups(studentId, column, access.disciplineId(), limit,
                        subgroups))
                .distinct().sorted().toList();
    }

    /** The request's configuration, checked against the gradebook's columns (400 with every problem at once). */
    private static ControlPeriodSettings settings(ComputationRequest request, StoredConfig config,
                                                  Map<UUID, JournalColumn> gradebookColumns, UUID columnId) {
        FieldErrors errors = new FieldErrors();
        if (request.includeKinds().contains(ColumnKind.CONTROL_PERIOD)) {
            errors.add("includeKinds", KINDS_NO_CONTROL_PERIOD);
        }
        if (request.includeKinds().contains(ColumnKind.SEMESTER_FINAL)
                || request.includeKinds().contains(ColumnKind.EXAM)) {
            errors.add("includeKinds", KINDS_NO_FINAL);
        }
        Map<UUID, Boolean> marked = new LinkedHashMap<>();
        List<SourceMark> ticks = request.marked() == null ? List.of() : request.marked();
        for (int i = 0; i < ticks.size(); i++) {
            SourceMark tick = ticks.get(i);
            JournalColumn source = gradebookColumns.get(tick.columnId());
            String field = "marked[%d].columnId".formatted(i);
            if (source == null) {
                errors.add(field, UNKNOWN_SOURCE);
            } else if (source.getKind() == ColumnKind.CONTROL_PERIOD || source.getId().equals(columnId)) {
                errors.add(field, SOURCE_CONTROL_PERIOD);
            } else if (source.getKind() == ColumnKind.SEMESTER_FINAL || source.getKind() == ColumnKind.EXAM) {
                errors.add(field, SOURCE_FINAL);
            } else if (marked.put(tick.columnId(), tick.included()) != null) {
                errors.add(field, DUPLICATE_SOURCE);
            }
        }
        boolean anyTicked = marked.containsValue(Boolean.TRUE);
        if (request.mode() == SourceMode.EXPLICIT && !anyTicked) {
            errors.add("marked", EXPLICIT_EMPTY);
        }
        if (request.mode() == SourceMode.PERIOD_AUTO && request.includeKinds().isEmpty() && !anyTicked) {
            errors.add("includeKinds", NOTHING_TO_COUNT);
        }
        errors.throwIfAny();
        EnumSet<ColumnKind> kinds = request.includeKinds().isEmpty() ? EnumSet.noneOf(ColumnKind.class)
                : EnumSet.copyOf(request.includeKinds());
        return new ControlPeriodSettings(request.mode(), kinds, request.rounding(), request.decimals(),
                request.minGrades(), config.settings().startsOn(), config.settings().endsOn(), marked);
    }

    private static boolean sameSettings(ControlPeriodSettings stored, ControlPeriodSettings next) {
        return stored.mode() == next.mode() && stored.includeKinds().equals(next.includeKinds())
                && stored.rounding() == next.rounding() && stored.decimals() == next.decimals()
                && stored.minGrades() == next.minGrades() && stored.marked().equals(next.marked());
    }

    /**
     * Checks every override before anything is written: the student is in the group on the КП's date and in the
     * caller's subgroups, a value has a reason and is on the scale, and the КП cell's version is the one read.
     */
    private Overrides planOverrides(GradebookAccess access, JournalColumn column, List<OverrideChange> overrides,
                                    GradeScale scale) {
        if (overrides.isEmpty()) {
            return new Overrides(Map.of(), Map.of());
        }
        FieldErrors errors = new FieldErrors();
        Set<UUID> seen = new HashSet<>();
        for (int i = 0; i < overrides.size(); i++) {
            if (!seen.add(overrides.get(i).studentId())) {
                errors.add("overrides[%d].studentId".formatted(i), DUPLICATE_STUDENT);
            }
        }
        errors.throwIfAny();
        List<GroupMember> members = contingent.members(access.groupId(), access.semesterStart(),
                access.semesterEnd());
        Set<Integer> limit = access.writeSubgroups(column);
        List<SubgroupSpan> subgroups = limit.isEmpty() ? List.of()
                : contingent.subgroupAssignments(access.semesterId(), access.groupId());
        Map<UUID, JournalEntry> current = new HashMap<>();
        entries.findAllByColumnIdInAndStudentIdIn(List.of(column.getId()), seen)
                .forEach(entry -> current.put(entry.getStudentId(), entry));
        for (OverrideChange change : overrides) {
            if (!CellRules.inColumn(change.studentId(), column, access.disciplineId(), members, List.of())) {
                throw new BusinessRuleException(JournalProblems.STUDENT_NOT_IN_GRADEBOOK, NOT_IN_GRADEBOOK);
            }
            if (!CellRules.inOwnSubgroups(change.studentId(), column, access.disciplineId(), limit, subgroups)) {
                throw JournalProblems.forbidden(JournalProblems.OTHER_SUBGROUP,
                        "Студент не у вашій підгрупі: ви ведете %s.".formatted(EntryBatchService.subgroupsText(
                                limit)));
            }
            if (change.grade() != null) {
                if (change.reason() == null || change.reason().isBlank()) {
                    throw new BusinessRuleException(OVERRIDE_REASON_REQUIRED, REASON_REQUIRED);
                }
                String outOfScale = CellRules.gradeOutOfScale(change.grade(), scale);
                if (outOfScale != null) {
                    throw new BusinessRuleException(JournalProblems.GRADE_OUT_OF_SCALE, outOfScale);
                }
            }
            JournalEntry cell = current.get(change.studentId());
            if (!Objects.equals(change.baseVersion(), cell == null ? null : cell.getVersion())) {
                throw new ObjectOptimisticLockingFailureException(JournalEntry.class, change.studentId());
            }
        }
        Set<UUID> markIds = current.values().stream().map(JournalEntry::getMarkId).filter(Objects::nonNull)
                .collect(Collectors.toSet());
        Map<UUID, String> codes = markIds.isEmpty() ? Map.of() : marks.findAllById(markIds).stream()
                .collect(Collectors.toMap(JournalMark::getId, JournalMark::getCode));
        return new Overrides(current, codes);
    }

    /**
     * Sets or removes the hand-set values (the other values of the КП cell — a mark, a comment, a label — stay); a
     * cell left empty is deleted. Every real change is audited as a cell change.
     *
     * @return the students whose КП cell changed
     */
    private Set<UUID> writeOverrides(GradebookAccess access, JournalColumn column, List<OverrideChange> overrides,
                                     Overrides planned, String reason) {
        Set<UUID> changed = new TreeSet<>();
        List<CellChange> audited = new ArrayList<>();
        for (OverrideChange change : overrides) {
            JournalEntry cell = planned.cells().get(change.studentId());
            CellValues before = cell == null ? null : values(cell, planned.codes());
            Integer grade = change.grade();
            String overrideReason = grade == null ? null : change.reason().strip();
            if (cell == null && grade == null) {
                continue;
            }
            UUID markId = cell == null ? null : cell.getMarkId();
            String comment = cell == null ? null : cell.getComment();
            UUID labelId = cell == null ? null : cell.getLabelId();
            boolean empty = grade == null && markId == null && comment == null && labelId == null;
            CellValues after = empty ? null : new CellValues(grade, markId == null ? null
                    : planned.codes().get(markId), comment, labelId, overrideReason);
            if (Objects.equals(before, after)) {
                continue;
            }
            UUID entryId;
            if (empty) {
                entryId = cell.getId();
                entries.delete(cell);
            } else {
                JournalEntry target = cell != null ? cell
                        : new JournalEntry(access.gradebookId(), column.getId(), change.studentId());
                target.set(grade, markId, comment, labelId, overrideReason, access.actor());
                if (cell == null) {
                    entries.save(target);
                }
                entryId = target.getId();
            }
            changed.add(change.studentId());
            audited.add(new CellChange(access.gradebookId(), column.getId(), change.studentId(), entryId, before,
                    after, access.actor(), access.accountId(), EntrySource.GRID, reason, null));
        }
        if (!audited.isEmpty()) {
            entries.flush();
            audited.forEach(audit::cell);
        }
        return changed;
    }

    private static CellValues values(JournalEntry entry, Map<UUID, String> codes) {
        return new CellValues(entry.getGrade(), entry.getMarkId() == null ? null : codes.get(entry.getMarkId()),
                entry.getComment(), entry.getLabelId(), entry.getOverrideReason());
    }

    /** The configuration as the audit keeps it. */
    static ObjectNode snapshot(ControlPeriodSettings settings) {
        ObjectNode node = JsonNodeFactory.instance.objectNode()
                .put("kind", ColumnKind.CONTROL_PERIOD.name())
                .put("mode", settings.mode().name())
                .put("rounding", settings.rounding().name())
                .put("decimals", settings.decimals())
                .put("minGrades", settings.minGrades());
        ArrayNode kinds = node.putArray("includeKinds");
        settings.includeKinds().stream().sorted().map(Enum::name).forEach(kinds::add);
        ArrayNode marked = node.putArray("marked");
        settings.marked().entrySet().stream().sorted(Map.Entry.comparingByKey()).forEach(tick -> marked
                .addObject().put("columnId", tick.getKey().toString()).put("included", tick.getValue()));
        return node;
    }

    private JournalColumn findColumn(UUID columnId) {
        return columns.findById(columnId).orElseThrow(() -> NotFoundException.of("Стовпець", columnId));
    }

    /** A substitute does not see a КП column; a hidden one is the managers' only (as in the read). */
    private static void requireVisible(GradebookAccess access, JournalColumn column) {
        if (!access.sees(column) || column.getState() == ColumnState.HIDDEN && !access.manages()) {
            throw NotFoundException.of("Стовпець", column.getId());
        }
    }

    private static void requireControlPeriod(JournalColumn column) {
        if (column.getKind() != ColumnKind.CONTROL_PERIOD) {
            throw new BusinessRuleException(NOT_CONTROL_PERIOD, NOT_CONTROL_PERIOD_DETAIL);
        }
    }

    /** Detached (ORPHANED) and hidden КП are read-only: 422 with the column's own code. */
    private void requireWritable(GradebookAccess access, JournalColumn column) {
        String readOnly = writableReason(access, column);
        if (JournalProblems.COLUMN_ORPHANED.equals(readOnly)) {
            throw new BusinessRuleException(JournalProblems.COLUMN_ORPHANED, DETACHED);
        }
        if (JournalProblems.COLUMN_HIDDEN.equals(readOnly)) {
            throw new BusinessRuleException(JournalProblems.COLUMN_HIDDEN, HIDDEN);
        }
        if (readOnly != null) {
            throw JournalProblems.notOwner(JournalAccess.MANAGE_ONLY);
        }
    }

    private String writableReason(GradebookAccess access, JournalColumn column) {
        Now now = time.now();
        return CellRules.readOnlyReason(access, column, now.date(), now.time(), null,
                properties.substituteAccessDays());
    }

    private static Column source(JournalColumn column) {
        return new Column(column.getId(), column.getKind(), column.getState(), column.date(),
                column.isCountsInAverage());
    }

    /** The КП cells of the students in the request and the codes of their marks (for the audit). */
    private record Overrides(Map<UUID, JournalEntry> cells, Map<UUID, String> codes) {
    }
}
