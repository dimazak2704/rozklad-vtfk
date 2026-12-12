package ua.vtc.rozklad.core.journal.internal;

import jakarta.persistence.EntityManager;
import java.time.Clock;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import java.util.function.Function;
import java.util.stream.Collectors;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.NullNode;
import ua.vtc.rozklad.core.calendar.BellTimes;
import ua.vtc.rozklad.core.contingent.ContingentQueries;
import ua.vtc.rozklad.core.contingent.GroupMember;
import ua.vtc.rozklad.core.contingent.StudentStatus;
import ua.vtc.rozklad.core.contingent.SubgroupSpan;
import ua.vtc.rozklad.core.journal.ColumnKind;
import ua.vtc.rozklad.core.journal.EntrySource;
import ua.vtc.rozklad.core.journal.GradeScale;
import ua.vtc.rozklad.core.journal.JournalChangeSource;
import ua.vtc.rozklad.core.journal.JournalClientOp;
import ua.vtc.rozklad.core.journal.JournalClientOpRepository;
import ua.vtc.rozklad.core.journal.JournalColumn;
import ua.vtc.rozklad.core.journal.JournalColumnRepository;
import ua.vtc.rozklad.core.journal.JournalEntry;
import ua.vtc.rozklad.core.journal.JournalEntryRepository;
import ua.vtc.rozklad.core.journal.JournalLabel;
import ua.vtc.rozklad.core.journal.JournalLabelRepository;
import ua.vtc.rozklad.core.journal.JournalMark;
import ua.vtc.rozklad.core.journal.JournalMarkRepository;
import ua.vtc.rozklad.core.journal.LabelTarget;
import ua.vtc.rozklad.core.journal.MarkAverageMode;
import ua.vtc.rozklad.core.journal.internal.GradebookDtos.BatchWarningDto;
import ua.vtc.rozklad.core.journal.internal.GradebookDtos.EntryBatchRequest;
import ua.vtc.rozklad.core.journal.internal.GradebookDtos.EntryBatchResponse;
import ua.vtc.rozklad.core.journal.internal.GradebookDtos.EntryOp;
import ua.vtc.rozklad.core.journal.internal.GradebookDtos.EntryOpResult;
import ua.vtc.rozklad.core.journal.internal.GradebookDtos.GradebookEntryDto;
import ua.vtc.rozklad.core.journal.internal.GradebookDtos.OpField;
import ua.vtc.rozklad.core.journal.internal.GradebookDtos.OpProblem;
import ua.vtc.rozklad.core.journal.internal.GradebookDtos.OpStatus;
import ua.vtc.rozklad.core.journal.internal.JournalAudit.CellChange;
import ua.vtc.rozklad.core.journal.internal.JournalAudit.CellValues;
import ua.vtc.rozklad.core.journal.internal.JournalTime.Now;
import ua.vtc.rozklad.core.journal.internal.finals.FinalsProblems;
import ua.vtc.rozklad.core.shared.error.BusinessRuleException;
import ua.vtc.rozklad.core.shared.error.FieldErrors;

/**
 * Writes cells in batches (design §5, §11.4, §11.8, §11.9). Every op is checked on its own: the column exists and
 * the caller may write it now, the student belongs to it on its date, {@code baseVersion} matches the stored cell,
 * the grade is on the scale, the mark and the label are known to the caller, a public comment has a comment
 * (DEC-16: a comment is hidden from the student unless {@code commentPublic}). Results: APPLIED, DUPLICATE (the
 * account already applied this {@code opId}: the first result again), CONFLICT (with the current cell), REJECTED
 * (with a code). An atomic batch (a paste) with any CONFLICT or REJECTED saves nothing: 422
 * {@code GRADEBOOK_BATCH_REJECTED} with the results. Every applied op leaves an audit row and its {@code opId};
 * the gradebook's revision grows once per batch that changed something.
 *
 * <p>Writers of one gradebook go one at a time (the gradebook row lock), so version checks cannot race.
 */
@Service
public class EntryBatchService {

    static final String BATCH_REJECTED = "Пакет відхилено: частину клітинок записати не можна, нічого не збережено.";
    /** An op makes a comment public in a cell that has no comment (DEC-16). */
    static final String COMMENT_PUBLIC_WITHOUT_COMMENT = "COMMENT_PUBLIC_WITHOUT_COMMENT";

    private static final Map<String, String> READ_ONLY_DETAILS = Map.of(
            JournalProblems.READ_ONLY_ROLE, "Цей стовпець ви можете лише переглядати.",
            JournalProblems.SUBSTITUTE_EXPIRED, "Строк, протягом якого заміна вносить оцінки, минув.",
            JournalProblems.COLUMN_ORPHANED,
            "Пари вже немає в розкладі: перенесіть стовпець на іншу пару або видаліть його.",
            JournalProblems.COLUMN_HIDDEN, "Стовпець приховано.",
            JournalProblems.OTHER_SUBGROUP, "Цю підгрупу веде інший викладач: ви вносите оцінки лише своїй підгрупі.",
            JournalProblems.PAIR_NOT_STARTED, "Пара ще не почалася: оцінки можна ставити з її початку.",
            JournalProblems.FINALS_LOCKED, JournalProblems.FINALS_LOCKED_DETAIL);

    /** Warnings of a batch (lane 3-1a): hints, never refusals. */
    static final String REPEATED_DIGIT = "REPEATED_DIGIT";
    static final String PAIR_CANCELLED = "PAIR_CANCELLED";
    static final String STUDENT_ON_LEAVE = "STUDENT_ON_LEAVE";
    static final String REPEATED_DIGIT_DETAIL = "Можливо, ви мали на увазі %d: оцінки %d у шкалі %d–%d немає.";
    static final String PAIR_CANCELLED_DETAIL = "Цю пару скасовано заміною: перевірте, чи оцінка стоїть у тій парі.";
    static final String STUDENT_ON_LEAVE_DETAIL = "Студент зараз в академічній відпустці.";

    private final JournalAccess journalAccess;
    private final JournalTime time;
    private final JournalColumnRepository columns;
    private final JournalEntryRepository entries;
    private final JournalMarkRepository marks;
    private final JournalLabelRepository labels;
    private final JournalClientOpRepository clientOps;
    private final ContingentQueries contingent;
    private final JournalAudit audit;
    private final JournalProperties properties;
    private final EntityManager entityManager;
    private final JsonMapper json;
    private final Clock clock;
    private final JournalEvents events;

    @SuppressWarnings("java:S107") // пакет перевіряє кожну дію за всіма правилами журналу
    EntryBatchService(JournalAccess journalAccess, JournalTime time, JournalColumnRepository columns,
                      JournalEntryRepository entries, JournalMarkRepository marks, JournalLabelRepository labels,
                      JournalClientOpRepository clientOps, ContingentQueries contingent, JournalAudit audit,
                      JournalProperties properties, EntityManager entityManager, JsonMapper json, Clock clock,
                      JournalEvents events) {
        this.journalAccess = journalAccess;
        this.time = time;
        this.columns = columns;
        this.entries = entries;
        this.marks = marks;
        this.labels = labels;
        this.clientOps = clientOps;
        this.contingent = contingent;
        this.audit = audit;
        this.properties = properties;
        this.entityManager = entityManager;
        this.json = json;
        this.clock = clock;
        this.events = events;
    }

    /**
     * {@code POST /api/me/journal/gradebooks/{id}/entries/batch}.
     *
     * @throws BusinessRuleException 422 {@code GRADEBOOK_BATCH_REJECTED} for an atomic batch with a failed op
     */
    @Transactional
    public EntryBatchResponse apply(UUID gradebookId, EntryBatchRequest request) {
        GradebookAccess access = journalAccess.resolveForCells(gradebookId);
        String reason = requireReason(access, request.reason());
        GradeScale scale = journalAccess.lockForCells(gradebookId).scale();
        return run(access, scale, request.ops(), Boolean.TRUE.equals(request.atomic()), request.source(),
                JournalChangeSource.of(request.source()), reason);
    }

    /**
     * A batch of an already resolved caller (a restore from the history goes through here too). A batch that
     * changed a cell publishes one {@code JournalEntriesChanged} with {@code changeSource}. The caller holds the
     * gradebook's lock ({@link JournalAccess#lockForCells}) and passes the scale it read under it.
     */
    EntryBatchResponse run(GradebookAccess access, GradeScale scale, List<EntryOp> ops, boolean atomic,
                           EntrySource source, JournalChangeSource changeSource, String reason) {
        Batch batch = load(access, ops, scale);
        List<EntryOpResult> results = new ArrayList<>(ops.size());
        Map<UUID, EntryOpResult> appliedNow = new HashMap<>();
        List<Applied> applied = new ArrayList<>();
        Set<String> touched = new HashSet<>();
        for (EntryOp op : ops) {
            EntryOpResult earlier = appliedNow.get(op.getOpId());
            if (earlier != null || batch.done().containsKey(op.getOpId())) {
                results.add(new EntryOpResult(op.getOpId(), OpStatus.DUPLICATE,
                        earlier != null ? earlier.entry() : batch.done().get(op.getOpId()), null, null));
                continue;
            }
            if (!touched.add(op.getColumnId() + ":" + op.getStudentId())) {
                // друга дія над тією самою клітинкою: попередня має бути в базі, щоб версія і вставки були точні
                entityManager.flush();
                touched.clear();
                touched.add(op.getColumnId() + ":" + op.getStudentId());
            }
            Outcome outcome = applyOne(access, batch, op);
            results.add(outcome.result());
            if (outcome.result().status() == OpStatus.APPLIED) {
                appliedNow.put(op.getOpId(), outcome.result());
                applied.add(new Applied(op, outcome));
            }
        }
        boolean failed = results.stream()
                .anyMatch(r -> r.status() == OpStatus.CONFLICT || r.status() == OpStatus.REJECTED);
        List<BatchWarningDto> warnings = warnings(batch, ops, results, applied);
        if (atomic && failed) {
            throw new BusinessRuleException(JournalProblems.BATCH_REJECTED, BATCH_REJECTED, warnings.isEmpty()
                    ? Map.of("results", results) : Map.of("results", results, "warnings", warnings));
        }
        if (applied.isEmpty()) {
            return new EntryBatchResponse(access.revision(), results, warnings);
        }
        entityManager.flush();
        Instant now = clock.instant();
        // версія й час клітинки відомі лише після запису в базу
        Map<UUID, GradebookEntryDto> entryByOp = new HashMap<>();
        for (Applied done : applied) {
            entryByOp.put(done.op().getOpId(), done.outcome().entry() == null ? null
                    : GradebookEntryDto.of(done.outcome().entry()));
            if (done.outcome().changed()) {
                audit.cell(new CellChange(access.gradebookId(), done.op().getColumnId(), done.op().getStudentId(),
                        done.outcome().entryId(), done.outcome().before(), done.outcome().after(), access.actor(),
                        access.accountId(), source, reason, done.op().getOpId()));
            }
            if (access.accountId() != null) {
                GradebookEntryDto entry = entryByOp.get(done.op().getOpId());
                JsonNode stored = entry == null ? NullNode.getInstance() : json.valueToTree(entry);
                clientOps.save(new JournalClientOp(access.accountId(), done.op().getOpId(), access.gradebookId(),
                        now, stored));
            }
        }
        List<EntryOpResult> finished = results.stream()
                .map(result -> entryByOp.containsKey(result.opId()) && result.status() != OpStatus.CONFLICT
                        && result.status() != OpStatus.REJECTED
                        ? new EntryOpResult(result.opId(), result.status(), entryByOp.get(result.opId()), null, null)
                        : result)
                .toList();
        List<EntryOp> changed = applied.stream().filter(a -> a.outcome().changed()).map(Applied::op).toList();
        if (changed.isEmpty()) {
            return new EntryBatchResponse(access.revision(), finished, warnings);
        }
        long revision = journalAccess.bumpRevision(access.gradebookId());
        events.entriesChanged(access, revision, changed.stream().map(EntryOp::getColumnId).toList(),
                changed.stream().map(EntryOp::getStudentId).toList(), changeSource);
        return new EntryBatchResponse(revision, finished, warnings);
    }

    /**
     * The batch's warnings (lane 3-1a), in op order: a refused out-of-scale grade made of one repeated digit that is
     * on the scale (55 → 5); a value written in a pair a change cancelled (one statement, only when an op's column
     * came from a change); a value written for a student on academic leave today (one statement, only when an op
     * wrote a value).
     */
    private List<BatchWarningDto> warnings(Batch batch, List<EntryOp> ops, List<EntryOpResult> results,
                                           List<Applied> applied) {
        List<BatchWarningDto> warnings = new ArrayList<>();
        for (int i = 0; i < ops.size(); i++) {
            EntryOp op = ops.get(i);
            OpProblem problem = results.get(i).problem();
            if (problem != null && JournalProblems.GRADE_OUT_OF_SCALE.equals(problem.code())) {
                Integer suggestion = repeatedDigit(op.getGrade(), batch.scale());
                if (suggestion != null) {
                    warnings.add(new BatchWarningDto(op.getOpId(), op.getColumnId(), op.getStudentId(),
                            REPEATED_DIGIT, REPEATED_DIGIT_DETAIL.formatted(suggestion, op.getGrade(),
                            batch.scale().min(), batch.scale().max()), suggestion));
                }
            }
        }
        List<EntryOp> written = applied.stream().map(Applied::op)
                .filter(op -> !op.isClear() && (op.has(OpField.GRADE) && op.getGrade() != null
                        || op.has(OpField.MARK_CODE) && op.getMarkCode() != null && !op.getMarkCode().isBlank()))
                .toList();
        if (written.isEmpty()) {
            return warnings;
        }
        Set<UUID> fromChanges = written.stream().map(op -> batch.columns().get(op.getColumnId()))
                .filter(column -> column != null && column.fromChange()).map(JournalColumn::getId)
                .collect(Collectors.toSet());
        Set<UUID> cancelled = fromChanges.isEmpty() ? Set.of() : Set.copyOf(columns.findCancelledAmong(fromChanges));
        Map<UUID, StudentStatus> statuses = contingent.statusesOn(
                written.stream().map(EntryOp::getStudentId).collect(Collectors.toSet()), batch.now().date());
        for (EntryOp op : written) {
            if (cancelled.contains(op.getColumnId())) {
                warnings.add(new BatchWarningDto(op.getOpId(), op.getColumnId(), op.getStudentId(), PAIR_CANCELLED,
                        PAIR_CANCELLED_DETAIL, null));
            }
            if (statuses.get(op.getStudentId()) == StudentStatus.ACADEMIC_LEAVE) {
                warnings.add(new BatchWarningDto(op.getOpId(), op.getColumnId(), op.getStudentId(),
                        STUDENT_ON_LEAVE, STUDENT_ON_LEAVE_DETAIL, null));
            }
        }
        return warnings;
    }

    /** 55 → 5 on a 1..5 scale: a grade of two or more equal digits whose single digit is on the scale. */
    static Integer repeatedDigit(Integer grade, GradeScale scale) {
        if (grade == null || grade < 10 || scale.contains(grade)) {
            return null;
        }
        String digits = String.valueOf(grade);
        if (digits.chars().distinct().count() != 1) {
            return null;
        }
        int digit = digits.charAt(0) - '0';
        return scale.contains(digit) ? digit : null;
    }

    /** ADMIN writes only with a reason (audited); the others' reason is kept when given. */
    static String requireReason(GradebookAccess access, String reason) {
        String stripped = reason == null || reason.isBlank() ? null : reason.strip();
        if (access.writeNeedsReason() && stripped == null) {
            new FieldErrors().add("reason", GradebookDtos.REASON_REQUIRED).throwIfAny();
        }
        return stripped;
    }

    private Batch load(GradebookAccess access, List<EntryOp> ops, GradeScale scale) {
        Set<UUID> columnIds = ops.stream().map(EntryOp::getColumnId).collect(Collectors.toSet());
        Set<UUID> studentIds = ops.stream().map(EntryOp::getStudentId).collect(Collectors.toSet());
        Map<UUID, JournalColumn> columnById = columns.findAllByIdInAndGradebookId(columnIds, access.gradebookId())
                .stream().collect(Collectors.toMap(JournalColumn::getId, Function.identity()));
        Map<String, JournalEntry> cells = new HashMap<>();
        entries.findAllByColumnIdInAndStudentIdIn(columnIds, studentIds)
                .forEach(entry -> cells.put(entry.getColumnId() + ":" + entry.getStudentId(), entry));
        List<GroupMember> members = contingent.members(access.groupId(), access.semesterStart(),
                access.semesterEnd());
        // підгрупи потрібні для стовпців підгруп і для викладача, що веде лише деякі підгрупи (D-F2)
        boolean subgroupColumns = columnById.values().stream().anyMatch(c -> c.getSubgroupNumber() > 0)
                || !access.writeSubgroups().isEmpty();
        List<SubgroupSpan> subgroups = subgroupColumns
                ? contingent.subgroupAssignments(access.semesterId(), access.groupId()) : List.of();
        List<JournalMark> visibleMarks = access.teacherId() == null ? marks.findCollege()
                : marks.findVisibleTo(access.teacherId());
        Map<String, JournalMark> markByCode = new HashMap<>();
        visibleMarks.stream().filter(JournalMark::isActive)
                .forEach(mark -> markByCode.put(MarkService.key(mark.getCode()), mark));
        Map<UUID, JournalMark> markById = visibleMarks.stream()
                .collect(Collectors.toMap(JournalMark::getId, Function.identity()));
        // клітинка може тримати позначку, якої автор пакета не бачить (іншого власника журналу): її код потрібен
        // для аудиту й для незмінного значення; додатковий запит лише тоді, коли така клітинка є
        Set<UUID> foreignMarks = cells.values().stream().map(JournalEntry::getMarkId)
                .filter(id -> id != null && !markById.containsKey(id)).collect(Collectors.toSet());
        if (!foreignMarks.isEmpty()) {
            marks.findAllById(foreignMarks).forEach(mark -> markById.put(mark.getId(), mark));
        }
        Map<UUID, JournalLabel> cellLabels = (access.teacherId() == null ? labels.findCollege()
                : labels.findVisibleTo(access.teacherId())).stream()
                .filter(label -> label.isActive() && label.getTarget() == LabelTarget.CELL)
                .collect(Collectors.toMap(JournalLabel::getId, Function.identity()));
        Map<UUID, GradebookEntryDto> done = new HashMap<>();
        if (access.accountId() != null) {
            clientOps.findAllByAccountIdAndOpIdIn(access.accountId(),
                            ops.stream().map(EntryOp::getOpId).collect(Collectors.toSet()))
                    .forEach(op -> done.put(op.getOpId(), op.getResult() == null || op.getResult().isNull() ? null
                            : json.treeToValue(op.getResult(), GradebookEntryDto.class)));
        }
        BellTimes bells = columnById.values().stream().anyMatch(c -> c.getKind() == ColumnKind.LESSON)
                ? time.bells(access) : BellTimes.none();
        return new Batch(columnById, cells, members, subgroups, markByCode, markById, cellLabels, done, bells,
                time.now(), scale);
    }

    private Outcome applyOne(GradebookAccess access, Batch batch, EntryOp op) {
        JournalColumn column = batch.columns().get(op.getColumnId());
        // заміна, чий строк минув, отримує SUBSTITUTE_EXPIRED для своєї пари, а не «стовпця немає»
        if (column == null || !access.sees(column) && !access.ownsAsSubstitute(column)) {
            return Outcome.rejected(op, JournalProblems.COLUMN_NOT_FOUND, "Такого стовпця в журналі немає.");
        }
        String readOnly = CellRules.readOnlyReason(access, column, batch.now().date(), batch.now().time(),
                column.getKind() == ColumnKind.LESSON
                        ? JournalTime.startOf(batch.bells(), column.date(), column.getSlotPair()) : null,
                properties.substituteAccessDays());
        if (readOnly != null) {
            String code = JournalProblems.READ_ONLY_ROLE.equals(readOnly) ? JournalProblems.NOT_OWNER : readOnly;
            return Outcome.rejected(op, code, READ_ONLY_DETAILS.get(readOnly));
        }
        if (!CellRules.inOwnSubgroups(op.getStudentId(), column, access.disciplineId(),
                access.writeSubgroups(column), batch.subgroups())) {
            // власник лише деяких підгруп не пише студентів чужої підгрупи навіть у стовпці всієї групи (D-F2)
            return Outcome.rejected(op, JournalProblems.OTHER_SUBGROUP,
                    "Студент не у вашій підгрупі: ви ведете %s.".formatted(subgroupsText(access.writeSubgroups())));
        }
        if (!CellRules.inColumn(op.getStudentId(), column, access.disciplineId(), batch.members(),
                batch.subgroups())) {
            return Outcome.rejected(op, JournalProblems.STUDENT_NOT_IN_GRADEBOOK, column.getSubgroupNumber() == 0
                    ? "Студент не навчається в групі на дату цього стовпця."
                    : "Студент не в %d підгрупі на дату цього стовпця.".formatted(column.getSubgroupNumber()));
        }
        String key = op.getColumnId() + ":" + op.getStudentId();
        JournalEntry current = batch.cells().get(key);
        if (op.has(OpField.BASE_VERSION)
                && !Objects.equals(op.getBaseVersion(), current == null ? null : current.getVersion())) {
            return new Outcome(new EntryOpResult(op.getOpId(), OpStatus.CONFLICT, null,
                    current == null ? null : GradebookEntryDto.of(current),
                    new OpProblem(JournalProblems.ENTRY_CHANGED, "Клітинку вже змінив інший користувач.")),
                    null, null, null, null, false);
        }
        CellValues before = current == null ? null : values(current, batch.markById());
        Values next = current == null ? Values.EMPTY : new Values(current.getGrade(), current.getMarkId(),
                current.getComment(), current.isCommentPublic(), current.getLabelId(), current.getOverrideReason());
        if (op.isClear()) {
            next = Values.EMPTY;
        } else {
            Change changed = change(op, column, next, batch);
            if (changed.rejection() != null) {
                return changed.rejection();
            }
            next = changed.values();
        }
        return write(access, batch, op, key, current, before, next);
    }

    /** Applies the present fields of the op to the values, or rejects the op. */
    private Change change(EntryOp op, JournalColumn column, Values values, Batch batch) {
        Integer grade = values.grade();
        UUID markId = values.markId();
        String comment = values.comment();
        boolean commentPublic = values.commentPublic();
        UUID labelId = values.labelId();
        String overrideReason = values.overrideReason();
        if (op.has(OpField.GRADE)) {
            grade = op.getGrade();
            String outOfScale = CellRules.gradeOutOfScale(grade, batch.scale());
            if (outOfScale != null) {
                return reject(op, JournalProblems.GRADE_OUT_OF_SCALE, outOfScale);
            }
        }
        if (op.has(OpField.MARK_CODE)) {
            String code = op.getMarkCode() == null ? "" : op.getMarkCode().strip();
            if (code.isEmpty()) {
                markId = null;
            } else {
                // «Н» і «н» — та сама позначка (§11.6)
                JournalMark mark = batch.markByCode().get(code.toLowerCase(Locale.ROOT));
                JournalMark kept = markId == null ? null : batch.markById().get(markId);
                if (mark == null && kept != null && MarkService.key(kept.getCode()).equals(MarkService.key(code))) {
                    // незмінна позначка клітинки: вимкнена або іншого власника журналу, але вже стоїть тут
                    mark = kept;
                }
                if (mark == null) {
                    return reject(op, JournalProblems.MARK_UNKNOWN,
                            "Позначки «%s» немає в довіднику.".formatted(code));
                }
                markId = mark.getId();
            }
        }
        if (op.has(OpField.COMMENT)) {
            String text = op.getComment() == null ? "" : op.getComment().strip();
            if (text.length() > GradebookDtos.COMMENT_MAX) {
                return reject(op, JournalProblems.COMMENT_TOO_LONG,
                        "Коментар — не більше %d символів.".formatted(GradebookDtos.COMMENT_MAX));
            }
            comment = text.isEmpty() ? null : text;
        }
        if (op.has(OpField.COMMENT_PUBLIC)) {
            commentPublic = Boolean.TRUE.equals(op.getCommentPublic());
            if (commentPublic && comment == null) {
                return reject(op, COMMENT_PUBLIC_WITHOUT_COMMENT,
                        "Студент може бачити лише коментар: спершу напишіть його.");
            }
        }
        // без коментаря нічого показувати студентові: прапорець не тримаємо
        commentPublic = commentPublic && comment != null;
        if (op.has(OpField.LABEL_ID)) {
            labelId = op.getLabelId();
            if (labelId != null && !batch.cellLabels().containsKey(labelId)) {
                return reject(op, JournalProblems.LABEL_UNKNOWN, "Такої мітки клітинки немає в довіднику.");
            }
        }
        boolean overridable = column.getKind() == ColumnKind.CONTROL_PERIOD
                || column.getKind() == ColumnKind.SEMESTER_FINAL;
        if (op.has(OpField.OVERRIDE_REASON)) {
            String text = op.getOverrideReason() == null ? "" : op.getOverrideReason().strip();
            if (!text.isEmpty() && !overridable) {
                return reject(op, JournalProblems.OVERRIDE_NOT_ALLOWED,
                        "Причину ручного значення вказують лише для контрольного періоду.");
            }
            overrideReason = text.isEmpty() ? null : text;
        }
        // оцінка в стовпці КП — ручне значення замість обчисленого: без причини не приймаємо (1-1a, як PUT computation)
        if (column.getKind() == ColumnKind.CONTROL_PERIOD && grade != null && overrideReason == null) {
            return reject(op, ControlPeriodService.OVERRIDE_REASON_REQUIRED, ControlPeriodService.REASON_REQUIRED);
        }
        // підсумкова (3-1a): вручну — оцінка з причиною або «на» (позначка, що рахується як 0)
        if (column.getKind() == ColumnKind.SEMESTER_FINAL) {
            if (grade != null && overrideReason == null) {
                return reject(op, FinalsProblems.FINAL_REASON_REQUIRED, FinalsProblems.FINAL_REASON_DETAIL);
            }
            JournalMark mark = markId == null ? null : batch.markById().get(markId);
            if (mark != null && mark.getAverageMode() != MarkAverageMode.ZERO) {
                return reject(op, FinalsProblems.FINAL_MARK_NOT_ALLOWED, FinalsProblems.FINAL_MARK_DETAIL);
            }
        }
        return new Change(new Values(grade, markId, comment, commentPublic, labelId, overrideReason), null);
    }

    private Outcome write(GradebookAccess access, Batch batch, EntryOp op, String key, JournalEntry current,
                          CellValues before, Values next) {
        if (next.empty()) {
            if (current == null) {
                return new Outcome(new EntryOpResult(op.getOpId(), OpStatus.APPLIED, null, null, null), null, null,
                        null, null, false);
            }
            entries.delete(current);
            batch.cells().remove(key);
            return new Outcome(new EntryOpResult(op.getOpId(), OpStatus.APPLIED, null, null, null), null,
                    current.getId(), before, null, true);
        }
        JournalEntry entry = current != null ? current
                : new JournalEntry(access.gradebookId(), op.getColumnId(), op.getStudentId());
        CellValues after = new CellValues(next.grade(), next.markId() == null ? null
                : batch.markById().get(next.markId()).getCode(), next.comment(), next.labelId(),
                next.overrideReason(), next.commentPublic());
        boolean changed = !after.equals(before);
        if (changed) {
            entry.set(next.grade(), next.markId(), next.comment(), next.commentPublic(), next.labelId(),
                    next.overrideReason(), access.actor());
            if (current == null) {
                entries.save(entry);
                batch.cells().put(key, entry);
            }
        }
        return new Outcome(new EntryOpResult(op.getOpId(), OpStatus.APPLIED, null, null, null), entry,
                entry.getId(), before, after, changed);
    }

    /** «підгрупу 2», «підгрупи 1, 3». */
    static String subgroupsText(Set<Integer> numbers) {
        String list = numbers.stream().sorted().map(String::valueOf).collect(Collectors.joining(", "));
        return (numbers.size() == 1 ? "підгрупу " : "підгрупи ") + list;
    }

    private static CellValues values(JournalEntry entry, Map<UUID, JournalMark> markById) {
        JournalMark mark = entry.getMarkId() == null ? null : markById.get(entry.getMarkId());
        return new CellValues(entry.getGrade(), mark == null ? null : mark.getCode(), entry.getComment(),
                entry.getLabelId(), entry.getOverrideReason(), entry.isCommentPublic());
    }

    private static Change reject(EntryOp op, String code, String detail) {
        return new Change(null, Outcome.rejected(op, code, detail));
    }

    /** The values after an op's fields, or why the op is rejected. */
    private record Change(Values values, Outcome rejection) {
    }

    /** What a cell holds while an op is applied. */
    private record Values(Integer grade, UUID markId, String comment, boolean commentPublic, UUID labelId,
                          String overrideReason) {

        static final Values EMPTY = new Values(null, null, null, false, null, null);

        boolean empty() {
            return grade == null && markId == null && comment == null && labelId == null;
        }
    }

    /** Everything a batch reads before applying its ops (a fixed number of queries). */
    private record Batch(Map<UUID, JournalColumn> columns, Map<String, JournalEntry> cells, List<GroupMember> members,
                         List<SubgroupSpan> subgroups, Map<String, JournalMark> markByCode,
                         Map<UUID, JournalMark> markById, Map<UUID, JournalLabel> cellLabels,
                         Map<UUID, GradebookEntryDto> done, BellTimes bells, Now now, GradeScale scale) {
    }

    /**
     * One op's outcome: the result, the stored cell after it ({@code null}: none), whether anything changed and
     * the values for the audit.
     */
    private record Outcome(EntryOpResult result, JournalEntry entry, UUID entryId, CellValues before,
                           CellValues after, boolean changed) {

        static Outcome rejected(EntryOp op, String code, String detail) {
            return new Outcome(new EntryOpResult(op.getOpId(), OpStatus.REJECTED, null, null,
                    new OpProblem(code, detail)), null, null, null, null, false);
        }
    }

    private record Applied(EntryOp op, Outcome outcome) {
    }
}
