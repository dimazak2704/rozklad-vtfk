package ua.vtc.rozklad.core.journal.internal;

import static ua.vtc.rozklad.core.shared.persistence.EntityGuards.checkVersion;

import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.JsonNodeFactory;
import tools.jackson.databind.node.ObjectNode;
import ua.vtc.rozklad.core.contingent.ContingentQueries;
import ua.vtc.rozklad.core.contingent.SubgroupSpan;
import ua.vtc.rozklad.core.journal.AuditOp;
import ua.vtc.rozklad.core.journal.ColumnKind;
import ua.vtc.rozklad.core.journal.JournalChangeSource;
import ua.vtc.rozklad.core.journal.ColumnState;
import ua.vtc.rozklad.core.journal.JournalColumn;
import ua.vtc.rozklad.core.journal.JournalColumnRepository;
import ua.vtc.rozklad.core.journal.JournalEntry;
import ua.vtc.rozklad.core.journal.JournalEntryRepository;
import ua.vtc.rozklad.core.journal.JournalLabel;
import ua.vtc.rozklad.core.journal.JournalLabelRepository;
import ua.vtc.rozklad.core.journal.JournalMark;
import ua.vtc.rozklad.core.journal.JournalMarkRepository;
import ua.vtc.rozklad.core.journal.LabelTarget;
import ua.vtc.rozklad.core.journal.internal.GradebookDtos.ColumnRequest;
import ua.vtc.rozklad.core.journal.internal.GradebookDtos.GradebookColumnDto;
import ua.vtc.rozklad.core.shared.error.BusinessRuleException;
import ua.vtc.rozklad.core.shared.error.FieldErrors;
import ua.vtc.rozklad.core.shared.error.NotFoundException;
import ua.vtc.rozklad.core.shared.text.UkrainianText;

/**
 * The owner's own columns (design §5): MODULE, CONTROL, LAB, COURSE_PROJECT, OTHER. A control period (КП) column is
 * a system column: the calendar makes, moves and detaches it ({@code ControlPeriodSync}), so nobody creates one
 * here; its owner only tints it (like a pair's column) and deletes it once its calendar period is gone (ORPHANED,
 * like a pair that left the timetable). An own column stands at its date after the pairs of the day. Creating and changing
 * one is audited as CONFIG; deleting one that holds entries needs {@code withEntries=true} (409
 * {@code COLUMN_HAS_ENTRIES} otherwise) and is audited as DELETE_COLUMN with every cell it held. An orphaned LESSON
 * column may be deleted the same way. Any column, a LESSON one too, may be tinted with a palette colour through the
 * same update (OWNER-FEEDBACK §1.4). Every change bumps the gradebook's revision. The semester final and the exam
 * (lane 3-1a) are system columns like a КП: the column sync makes them, the owner only tints them and never deletes
 * them. While the statement is closed no column is created, changed or deleted (409 {@code FINALS_LOCKED}).
 */
@Service
public class CustomColumnService {

    /** Own columns stand after the pairs of their day: positions from here up. */
    static final int CUSTOM_POSITION_BASE = 100;
    static final String KIND_NOT_SUPPORTED = "Стовпці контрольних періодів додає календар: адміністратор позначає "
            + "КП у «Календарі», і стовпець з’являється в кінці періоду.";
    static final String CONTROL_PERIOD_COLOUR_ONLY = "У стовпці КП змінюється лише колір: решту задає календар, а "
            + "розрахунок — вікно «Як рахується КП».";
    static final String CONTROL_PERIOD_ATTACHED = "Стовпець КП прибирається разом із контрольним періодом у "
            + "календарі; видалити можна лише стовпець КП, якого в календарі вже немає.";
    static final String NOT_CUSTOM = "Стовпці пар створює й змінює розклад.";
    static final String LESSON_COLOUR_ONLY = "У стовпці пари змінюється лише колір: решту задає розклад.";
    static final String FINAL_KIND_NOT_SUPPORTED = "Стовпці підсумкової та іспиту журнал додає сам: іспит — коли "
            + "формою контролю дисципліни є іспит.";
    static final String FINAL_COLOUR_ONLY = "У стовпці підсумкової чи іспиту змінюється лише колір.";
    static final String FINAL_NOT_DELETABLE = "Стовпці підсумкової та іспиту не видаляються.";
    static final String OTHER_SUBGROUP_COLUMN = "Цей стовпець веде викладач іншої підгрупи: видалити його може він.";

    private final JournalAccess journalAccess;
    private final JournalColumnRepository columns;
    private final JournalEntryRepository entries;
    private final JournalLabelRepository labels;
    private final JournalMarkRepository marks;
    private final JournalAudit audit;
    private final JournalEvents events;
    private final ContingentQueries contingent;

    @SuppressWarnings("java:S107") // стовпець зачіпає клітинки, довідники, аудит, події й підгрупи (D-F2)
    CustomColumnService(JournalAccess journalAccess, JournalColumnRepository columns, JournalEntryRepository entries,
                        JournalLabelRepository labels, JournalMarkRepository marks, JournalAudit audit,
                        JournalEvents events, ContingentQueries contingent) {
        this.journalAccess = journalAccess;
        this.columns = columns;
        this.entries = entries;
        this.labels = labels;
        this.marks = marks;
        this.audit = audit;
        this.events = events;
        this.contingent = contingent;
    }

    @Transactional
    public GradebookColumnDto create(UUID gradebookId, ColumnRequest request) {
        GradebookAccess access = journalAccess.resolveForManagement(gradebookId);
        String reason = EntryBatchService.requireReason(access, request.reason());
        requireCustomKind(request.kind());
        validate(access, request);
        journalAccess.lockOpen(gradebookId);
        int position = Math.max(CUSTOM_POSITION_BASE, columns.maxCustomPosition(gradebookId, request.date())) + 1;
        JournalColumn column = JournalColumn.custom(gradebookId, request.kind(), subgroup(request),
                request.date(), position);
        describe(column, request, position);
        paint(column, request);
        columns.saveAndFlush(column);
        audit.write(gradebookId, AuditOp.CONFIG, access.actor(), access.accountId(), row -> row
                .cell(column.getId(), null, null).change(null, describe(column)).reason(reason));
        changed(access, column.getId(), List.of());
        return dto(column, 0);
    }

    @Transactional
    public GradebookColumnDto update(UUID gradebookId, UUID columnId, ColumnRequest request) {
        GradebookAccess access = journalAccess.resolveForManagement(gradebookId);
        String reason = EntryBatchService.requireReason(access, request.reason());
        journalAccess.lockOpen(gradebookId);
        JournalColumn column = find(gradebookId, columnId);
        if (column.getKind() == ColumnKind.LESSON || column.getKind().system() || colourOnly(request)) {
            return paintOnly(access, column, request, reason);
        }
        checkVersion(column, request.version());
        if (request.kind() != column.getKind()) {
            new FieldErrors().add("kind", "Вид стовпця не змінюється: створіть новий стовпець.").throwIfAny();
        }
        validate(access, request);
        ObjectNode before = describe(column);
        int position = column.getAnchorDate().equals(request.date()) ? column.getPosition()
                : Math.max(CUSTOM_POSITION_BASE, columns.maxCustomPosition(gradebookId, request.date())) + 1;
        describe(column, request, position);
        paint(column, request);
        columns.flush();
        audit.write(gradebookId, AuditOp.CONFIG, access.actor(), access.accountId(), row -> row
                .cell(column.getId(), null, null).change(before, describe(column)).reason(reason));
        List<JournalEntry> held = entries.findAllByColumnId(columnId);
        // the column's date or «counts in average» may move its cells' place in averages
        changed(access, column.getId(), held.stream().map(JournalEntry::getStudentId).toList());
        return dto(column, held.size());
    }

    /**
     * Only the colour of a column: the one thing the owner changes in a pair's or a КП column, and a colour-only PUT
     * of an own column (none of the descriptive fields). Any other field on a LESSON or КП column is refused (400);
     * {@code version} is required.
     */
    private GradebookColumnDto paintOnly(GradebookAccess access, JournalColumn column, ColumnRequest request,
                                         String reason) {
        FieldErrors errors = new FieldErrors();
        if (request.kind() != column.getKind()) {
            errors.add("kind", "Вид стовпця не змінюється: створіть новий стовпець.");
        }
        if (request.title() != null || request.shortTitle() != null || request.labelId() != null
                || request.countsInAverage() != null
                || request.date() != null && !request.date().equals(column.date())
                || request.subgroupNumber() != null && request.subgroupNumber() != column.getSubgroupNumber()) {
            errors.add("colour", switch (column.getKind()) {
                case CONTROL_PERIOD -> CONTROL_PERIOD_COLOUR_ONLY;
                case SEMESTER_FINAL, EXAM -> FINAL_COLOUR_ONLY;
                default -> LESSON_COLOUR_ONLY;
            });
        }
        if (request.version() == null) {
            errors.add("version", "Вкажіть версію стовпця.");
        }
        validateColour(request.colour(), errors);
        errors.throwIfAny();
        checkVersion(column, request.version());
        ObjectNode before = describe(column);
        paint(column, request);
        columns.flush();
        audit.write(access.gradebookId(), AuditOp.CONFIG, access.actor(), access.accountId(), row -> row
                .cell(column.getId(), null, null).change(before, describe(column)).reason(reason));
        changed(access, column.getId(), List.of());
        return dto(column, (int) entries.countByColumnId(column.getId()));
    }

    /**
     * Deletes an own column, or a LESSON or КП column whose pair or calendar period is gone (ORPHANED; 422
     * {@code COLUMN_NOT_CUSTOM} otherwise). With entries only when
     * {@code withEntries}: they go too, kept in the audit (DELETE_COLUMN).
     */
    @Transactional
    public void delete(UUID gradebookId, UUID columnId, Long version, boolean withEntries, String requestReason) {
        GradebookAccess access = journalAccess.resolveForManagement(gradebookId);
        String reason = EntryBatchService.requireReason(access, requestReason);
        journalAccess.lockOpen(gradebookId);
        JournalColumn column = find(gradebookId, columnId);
        if (column.getKind() == ColumnKind.SEMESTER_FINAL || column.getKind() == ColumnKind.EXAM) {
            throw new BusinessRuleException(JournalProblems.COLUMN_NOT_CUSTOM, FINAL_NOT_DELETABLE);
        }
        if (column.getKind() == ColumnKind.LESSON && column.getState() != ColumnState.ORPHANED) {
            throw new BusinessRuleException(JournalProblems.COLUMN_NOT_CUSTOM, NOT_CUSTOM);
        }
        if (column.getKind() == ColumnKind.CONTROL_PERIOD && column.getState() != ColumnState.ORPHANED) {
            // активний КП відтворила б наступна синхронізація з календарем
            throw new BusinessRuleException(JournalProblems.COLUMN_NOT_CUSTOM, CONTROL_PERIOD_ATTACHED);
        }
        checkVersion(column, version);
        List<JournalEntry> held = entries.findAllByColumnId(columnId);
        requireOwnSubgroups(access, column, held);
        if (!held.isEmpty() && !withEntries) {
            throw JournalProblems.columnHasEntries(held.size());
        }
        ObjectNode before = describe(column);
        if (!held.isEmpty()) {
            Map<UUID, String> codes = marks.findAllById(held.stream().map(JournalEntry::getMarkId)
                    .filter(Objects::nonNull).collect(Collectors.toSet())).stream()
                    .collect(Collectors.toMap(JournalMark::getId, JournalMark::getCode));
            ArrayNode cells = before.putArray("entries");
            for (JournalEntry entry : held) {
                ObjectNode cell = (ObjectNode) JournalAudit.snapshot(new JournalAudit.CellValues(entry.getGrade(),
                        codes.get(entry.getMarkId()), entry.getComment(), entry.getLabelId(),
                        entry.getOverrideReason(), entry.isCommentPublic()));
                cell.put("studentId", entry.getStudentId().toString());
                cells.add(cell);
            }
            entries.deleteAll(held);
        }
        columns.delete(column);
        columns.flush();
        audit.write(gradebookId, held.isEmpty() ? AuditOp.CONFIG : AuditOp.DELETE_COLUMN, access.actor(),
                access.accountId(), row -> row.cell(columnId, null, null).change(before, null).reason(reason));
        changed(access, columnId, held.stream().map(JournalEntry::getStudentId).toList());
    }

    /**
     * An owner of some subgroups deletes neither another subgroup's column nor a column holding entries of another
     * subgroup's students: deleting them would erase grades it may not write (D-F2). 403 {@code OTHER_SUBGROUP}.
     */
    private void requireOwnSubgroups(GradebookAccess access, JournalColumn column, List<JournalEntry> held) {
        Set<Integer> limit = access.writeSubgroups(column);
        if (limit.isEmpty()) {
            return;
        }
        if (!access.writesSubgroup(column)) {
            throw JournalProblems.forbidden(JournalProblems.OTHER_SUBGROUP, OTHER_SUBGROUP_COLUMN);
        }
        if (held.isEmpty()) {
            return;
        }
        List<SubgroupSpan> subgroups = contingent.subgroupAssignments(access.semesterId(), access.groupId());
        boolean foreign = held.stream().anyMatch(entry -> !CellRules.inOwnSubgroups(entry.getStudentId(), column,
                access.disciplineId(), limit, subgroups));
        if (foreign) {
            throw JournalProblems.forbidden(JournalProblems.OTHER_SUBGROUP,
                    "У стовпці є оцінки студентів, яких ви не ведете (ви ведете %s): видалити його може адміністратор."
                            .formatted(EntryBatchService.subgroupsText(limit)));
        }
    }

    private void changed(GradebookAccess access, UUID columnId, List<UUID> studentIds) {
        long revision = journalAccess.bumpRevision(access.gradebookId());
        events.entriesChanged(access, revision, List.of(columnId), studentIds, JournalChangeSource.COLUMN);
    }

    private void validate(GradebookAccess access, ColumnRequest request) {
        FieldErrors errors = new FieldErrors();
        if (request.title() == null || request.title().isBlank()) {
            errors.add("title", "Вкажіть назву стовпця.");
        }
        validateColour(request.colour(), errors);
        if (request.date() == null) {
            errors.add("date", "Вкажіть дату стовпця.");
        } else if (!access.semesterContains(request.date())) {
            errors.add("date", "Дата має бути в межах семестру (%s – %s).".formatted(
                    UkrainianText.date(access.semesterStart()), UkrainianText.date(access.semesterEnd())));
        }
        int subgroup = subgroup(request);
        if (subgroup > 0 && !access.groupSubgroups().contains(subgroup)) {
            errors.add("subgroupNumber", "У групі %s немає підгрупи %d.".formatted(access.group().code(), subgroup));
        }
        if (request.labelId() != null) {
            JournalLabel label = labels.findById(request.labelId()).orElse(null);
            boolean visible = label != null && (label.getOwnerTeacherId() == null
                    || access.teacherId() != null && label.isOwnedBy(access.teacherId()));
            if (!visible || label.getTarget() != LabelTarget.COLUMN || !label.isActive()) {
                errors.add("labelId", "Такої мітки стовпця немає в довіднику.");
            }
        }
        errors.throwIfAny();
    }

    private static void validateColour(String colour, FieldErrors errors) {
        if (colour != null && !colour.isBlank() && !ColumnColours.known(colour.strip())) {
            errors.add("colour", ColumnColours.UNKNOWN);
        }
    }

    /** A request with none of the descriptive fields: it changes only the colour and its meaning. */
    private static boolean colourOnly(ColumnRequest request) {
        return request.title() == null && request.shortTitle() == null && request.date() == null
                && request.subgroupNumber() == null && request.labelId() == null
                && request.countsInAverage() == null;
    }

    /**
     * {@code colour}: {@code null} keeps it, blank removes it (and its meaning), a token sets it.
     * {@code colourMeaning}: {@code null} keeps it, blank removes it, text sets it.
     */
    private static void paint(JournalColumn column, ColumnRequest request) {
        String colour = request.colour() == null ? column.getColour()
                : request.colour().isBlank() ? null : request.colour().strip();
        String meaning = request.colourMeaning() == null ? column.getColourMeaning()
                : request.colourMeaning().isBlank() ? null : request.colourMeaning().strip();
        column.paint(colour, meaning);
    }

    private static void requireCustomKind(ColumnKind kind) {
        if (kind == ColumnKind.LESSON) {
            throw new BusinessRuleException(JournalProblems.COLUMN_NOT_CUSTOM, NOT_CUSTOM);
        }
        if (kind == ColumnKind.CONTROL_PERIOD) {
            throw new BusinessRuleException(JournalProblems.COLUMN_KIND_NOT_SUPPORTED, KIND_NOT_SUPPORTED);
        }
        if (kind == ColumnKind.SEMESTER_FINAL || kind == ColumnKind.EXAM) {
            throw new BusinessRuleException(JournalProblems.COLUMN_KIND_NOT_SUPPORTED, FINAL_KIND_NOT_SUPPORTED);
        }
    }

    private static int subgroup(ColumnRequest request) {
        return request.subgroupNumber() == null ? 0 : request.subgroupNumber();
    }

    private static void describe(JournalColumn column, ColumnRequest request, int position) {
        String shortTitle = request.shortTitle() == null || request.shortTitle().isBlank() ? null
                : request.shortTitle().strip();
        column.describe(request.title().strip(), shortTitle, request.date(), position, subgroup(request),
                request.labelId(), request.countsInAverage() == null || request.countsInAverage());
    }

    private static ObjectNode describe(JournalColumn column) {
        return JsonNodeFactory.instance.objectNode()
                .put("kind", column.getKind().name())
                .put("title", column.getTitle())
                .put("shortTitle", column.getShortTitle())
                .put("date", column.date() == null ? null : column.date().toString())
                .put("pair", column.getSlotPair())
                .put("subgroup", column.getSubgroupNumber())
                .put("labelId", column.getLabelId() == null ? null : column.getLabelId().toString())
                .put("countsInAverage", column.isCountsInAverage())
                .put("colour", column.getColour())
                .put("colourMeaning", column.getColourMeaning());
    }

    private JournalColumn find(UUID gradebookId, UUID columnId) {
        JournalColumn column = columns.findById(columnId).orElseThrow(() -> NotFoundException.of("Стовпець",
                columnId));
        if (!column.getGradebookId().equals(gradebookId)) {
            throw NotFoundException.of("Стовпець", columnId);
        }
        return column;
    }

    private static GradebookColumnDto dto(JournalColumn column, int entryCount) {
        return new GradebookColumnDto(column.getId(), column.getKind(), column.getState(),
                column.getSubgroupNumber(), column.date(), column.getSlotPair(), null, null, column.getTitle(),
                column.getShortTitle(), column.getPosition(), null, null, column.getLabelId(),
                column.isCountsInAverage(), true, null, entryCount, column.getVersion(), column.getColour(),
                column.getColourMeaning());
    }
}
