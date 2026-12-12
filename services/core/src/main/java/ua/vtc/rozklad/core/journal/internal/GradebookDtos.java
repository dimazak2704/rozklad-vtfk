package ua.vtc.rozklad.core.journal.internal;

import jakarta.validation.Valid;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalTime;
import java.util.EnumSet;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import tools.jackson.databind.JsonNode;
import ua.vtc.rozklad.contracts.ChangeKind;
import ua.vtc.rozklad.contracts.LessonKind;
import ua.vtc.rozklad.core.catalog.DisciplineRef;
import ua.vtc.rozklad.core.catalog.GroupRef;
import ua.vtc.rozklad.core.catalog.TeacherRef;
import ua.vtc.rozklad.core.contingent.StudentRef;
import ua.vtc.rozklad.core.contingent.StudentStatus;
import ua.vtc.rozklad.core.journal.AuditOp;
import ua.vtc.rozklad.core.journal.ColumnKind;
import ua.vtc.rozklad.core.journal.ColumnState;
import ua.vtc.rozklad.core.journal.ControlPeriodStatus;
import ua.vtc.rozklad.core.journal.EntrySource;
import ua.vtc.rozklad.core.journal.GradeScale;
import ua.vtc.rozklad.core.journal.GradeScaleSource;
import ua.vtc.rozklad.core.journal.GradebookRole;
import ua.vtc.rozklad.core.journal.JournalEntry;
import ua.vtc.rozklad.core.journal.JournalStudentLabel;
import ua.vtc.rozklad.core.journal.LessonLog;
import ua.vtc.rozklad.core.journal.internal.DictionaryDtos.LabelDto;
import ua.vtc.rozklad.core.journal.internal.DictionaryDtos.MarkDto;
import ua.vtc.rozklad.core.journal.internal.finals.FinalsDtos.FinalValueDto;
import ua.vtc.rozklad.core.journal.internal.finals.FinalsDtos.FinalsStateDto;
import ua.vtc.rozklad.core.timetable.LessonOrigin;

/** DTOs of {@code /api/me/journal/gradebooks/**}; they match the web's {@code Gradebook*} types. */
public final class GradebookDtos {

    /** The most ops of one batch (design §5). */
    public static final int MAX_OPS = 500;
    public static final int COMMENT_MAX = 500;
    public static final String REASON_REQUIRED = "Адміністратор вносить зміни лише з причиною.";

    private GradebookDtos() {
    }

    /**
     * A row of the gradebook list. {@code subgroups}: numbers of the subgroups in the columns (split ones);
     * {@code gradeScale}: the gradebook's effective scale (D-F1).
     */
    public record GradebookSummaryDto(UUID id, UUID semesterId, GroupRef group, DisciplineRef discipline,
                                      List<TeacherRef> teachers, GradebookRole role, boolean split,
                                      List<Integer> subgroups, int studentCount, int columnCount, int orphanedCount,
                                      Instant lastEntryAt, long revision, GradeScale gradeScale) {
    }

    /** A student as the gradebook shows them: name parts, full and short name. */
    public record StudentNameDto(UUID id, String lastName, String firstName, String middleName, String fullName,
                                 String shortName) {

        public static StudentNameDto of(StudentRef ref) {
            return new StudentNameDto(ref.id(), ref.lastName(), ref.firstName(), ref.middleName(), ref.fullName(),
                    ref.shortName());
        }
    }

    public record SubgroupPeriodDto(int number, LocalDate validFrom, LocalDate validTo) {
    }

    public record MembershipPeriodDto(LocalDate from, LocalDate to) {
    }

    /**
     * A student row: in the group from {@code memberFrom} to {@code memberTo} (all spans in {@code memberships});
     * a cell outside them or outside the column's subgroup is not writable (§11.1). {@code subgroups}: the
     * discipline's effective subgroup over the semester, empty when the discipline is not split.
     */
    public record GradebookStudentDto(StudentNameDto student, int position, LocalDate memberFrom, LocalDate memberTo,
                                      List<MembershipPeriodDto> memberships, StudentStatus status,
                                      List<SubgroupPeriodDto> subgroups) {
    }

    public record LessonSnapshotDto(UUID lessonId, LessonOrigin origin, LessonKind lessonKind, TeacherRef teacher,
                                    boolean online, UUID changeId, ChangeKind changeKind) {
    }

    public record SlotDto(LocalDate date, int pair) {
    }

    /**
     * A column. {@code writable}/{@code readOnlyReason}: whether the caller may write it now ({@code
     * PAIR_NOT_STARTED}, {@code COLUMN_ORPHANED}, {@code COLUMN_HIDDEN}, {@code READ_ONLY_ROLE},
     * {@code SUBSTITUTE_EXPIRED}, {@code OTHER_SUBGROUP}). {@code colour}: the palette token tinting the whole column
     * ({@code null}: none); {@code colourMeaning}: what it means, for the legend ({@code null}: not explained).
     */
    public record GradebookColumnDto(UUID id, ColumnKind kind, ColumnState state, int subgroupNumber, LocalDate date,
                                     Integer pair, LocalTime startsAt, LocalTime endsAt, String title,
                                     String shortTitle, int position, LessonSnapshotDto lesson, SlotDto movedFrom,
                                     UUID labelId, boolean countsInAverage, boolean writable, String readOnlyReason,
                                     int entryCount, long version, String colour, String colourMeaning) {
    }

    /**
     * A cell; {@code updatedBy}: who changed it last («Кренцін М.Д.», «Адміністратор»); {@code commentPublic}: the
     * student sees the comment (DEC-16, lane 1-9).
     */
    public record GradebookEntryDto(UUID id, UUID columnId, UUID studentId, Integer grade, UUID markId,
                                    String comment, UUID labelId, String overrideReason, long version,
                                    Instant updatedAt, String updatedBy, boolean commentPublic) {

        static GradebookEntryDto of(JournalEntry entry) {
            return new GradebookEntryDto(entry.getId(), entry.getColumnId(), entry.getStudentId(), entry.getGrade(),
                    entry.getMarkId(), entry.getComment(), entry.getLabelId(), entry.getOverrideReason(),
                    entry.getVersion(), entry.getUpdatedAt(), entry.getUpdatedBy(), entry.isCommentPublic());
        }
    }

    public record StudentLabelDto(UUID id, UUID studentId, UUID labelId, UUID gradebookId, LocalDate validFrom,
                                  LocalDate validTo, long version) {

        static StudentLabelDto of(JournalStudentLabel label) {
            return new StudentLabelDto(label.getId(), label.getStudentId(), label.getLabelId(),
                    label.getGradebookId(), label.getValidFrom(), label.getValidTo(), label.getVersion());
        }
    }

    /**
     * The lesson log of a LESSON column (D-F3): the pair's topic ({@code null}: cleared), its row version for the
     * next PUT, who changed it last and when. 2-1a adds the kind, the hours and the program topic.
     */
    /**
     * The log of a pair: its topic and the topic of the gradebook's plan it covered ({@code planItemId}, J-02;
     * {@code null}: the teacher's own text).
     */
    public record LessonLogDto(UUID columnId, String topic, UUID planItemId, long version, Instant updatedAt,
                               String updatedBy) {

        public static LessonLogDto of(LessonLog log) {
            return new LessonLogDto(log.getColumnId(), log.getTopic(), log.getPlanItemId(), log.getVersion(),
                    log.getUpdatedAt(), log.getUpdatedBy());
        }
    }

    /**
     * {@code PUT /api/me/journal/columns/{cid}/log}: {@code version} null = no log yet; a blank topic clears it (and its
     * plan topic). {@code planItemId}: the plan topic the pair covered (a blank topic then takes its title); without it
     * the stored plan topic is kept while the topic stays, unless {@code unlinkPlanItem}.
     */
    public record LessonLogRequest(
            @Size(max = LessonLog.TOPIC_MAX, message = "Тема пари — не більше 500 символів.") String topic,
            Long version,
            @Size(max = 500) String reason,
            UUID planItemId,
            Boolean unlinkPlanItem) {

        public LessonLogRequest(String topic, Long version, String reason) {
            this(topic, version, reason, null, null);
        }
    }

    /**
     * The gradebook's grade scale in a read (D-F1): the scale with its bounds, where it comes from, whether the
     * gradebook holds grades, whether the caller may change it now ({@code changeable}: the owner while there are
     * no grades, ADMIN with a reason) and the gradebook's version for {@code PUT .../grade-scale}.
     */
    public record GradeScaleDto(GradeScale scale, int min, int max, GradeScaleSource source, boolean hasGrades,
                                boolean changeable, long version) {
    }

    /** {@code PUT /api/me/journal/gradebooks/{id}/grade-scale}: {@code gradeScale} null = inherit the defaults. */
    public record GradeScaleRequest(
            GradeScale gradeScale,
            @NotNull(message = "Вкажіть версію журналу.") Long version,
            @Size(max = 500) String reason) {
    }

    /**
     * The whole gradebook in one read (ETag, §11.4). A substitute gets the students and its own columns only.
     * {@code hoursPerPair} (setting {@code accounting.hoursPerPair}) lets the client count absence hours of marks
     * without their own hours, as {@code JournalQueries} does. {@code log}: the topics of the LESSON columns
     * (D-F3). {@code scale}: the grade scale (D-F1). {@code writeSubgroups}: the subgroups whose students the caller
     * may write, empty = no limit (an owner of some subgroups only, D-F2); a pair the caller substitutes in has no
     * limit, which its column's {@code writable} already says. {@code derived}: the computed values of the control
     * period (КП) columns in the read (J-01), sparse like {@code entries}. {@code controlPeriods}: every КП of the
     * gradebook, for the range filter, whatever the range. {@code range}: the range read ({@code all} or
     * {@code kp<N>}): columns, entries, logs and derived values are only those of the range (the SEMESTER_FINAL
     * column is dated on the semester's last day, so it is in a КП range only when that КП ends then). {@code
     * finals}: every student's semester final with its explanation, whatever the range; {@code finalsState}: the
     * formula, the control form, the statement's closing and the debts (lane 3-1a; empty and {@code null} for a
     * substitute, who sees only its own pairs).
     */
    public record GradebookDto(GradebookSummaryDto gradebook, List<GradebookStudentDto> students,
                               List<GradebookColumnDto> columns, List<GradebookEntryDto> entries,
                               List<LessonLogDto> log, List<MarkDto> marks, List<LabelDto> labels,
                               List<StudentLabelDto> studentLabels, boolean writeNeedsReason, long revision,
                               int hoursPerPair, GradeScaleDto scale, List<Integer> writeSubgroups,
                               List<DerivedValueDto> derived, List<ControlPeriodRefDto> controlPeriods,
                               String range, List<FinalValueDto> finals, FinalsStateDto finalsState) {

        public GradebookDto {
            finals = finals == null ? List.of() : finals;
        }

        /** Without the finals (lane 3-1a): the readers that were written before them. */
        public GradebookDto(GradebookSummaryDto gradebook, List<GradebookStudentDto> students,
                            List<GradebookColumnDto> columns, List<GradebookEntryDto> entries, List<LessonLogDto> log,
                            List<MarkDto> marks, List<LabelDto> labels, List<StudentLabelDto> studentLabels,
                            boolean writeNeedsReason, long revision, int hoursPerPair, GradeScaleDto scale,
                            List<Integer> writeSubgroups, List<DerivedValueDto> derived,
                            List<ControlPeriodRefDto> controlPeriods, String range) {
            this(gradebook, students, columns, entries, log, marks, labels, studentLabels, writeNeedsReason, revision,
                    hoursPerPair, scale, writeSubgroups, derived, controlPeriods, range, List.of(), null);
        }
    }

    /**
     * A computed value of a control period (КП) column for one student (J-01): computed on read from the period's
     * grades, or the teacher's override. Students with nothing to count are left out.
     *
     * @param value      the value in the gradebook's scale ({@code null}: {@code TOO_FEW_GRADES}, «н/а — замало
     *                   оцінок»); one decimal when the КП is set to one
     * @param overridden the teacher set the value by hand
     * @param reason     why ({@code overridden} only; {@code null} for an override written before reasons were
     *                   required)
     */
    public record DerivedValueDto(UUID columnId, UUID studentId, BigDecimal value, ControlPeriodStatus status,
                                  boolean overridden, String reason) {
    }

    /**
     * A control period (КП) of the gradebook: its column, its order («КП1»), its bounds and whether the calendar
     * period is gone ({@code detached}: the column is kept read-only with its last bounds). {@code range}: the value
     * of {@code ?range=} that reads only this КП.
     */
    public record ControlPeriodRefDto(UUID columnId, int number, String title, String periodTitle,
                                      LocalDate startsOn, LocalDate endsOn, boolean detached, String range) {
    }

    /**
     * A batch of cell ops. {@code atomic} (a paste): any rejected or conflicting op rolls back everything, 422
     * {@code GRADEBOOK_BATCH_REJECTED} with {@code results}; otherwise (the offline queue) each op on its own.
     * {@code reason} is required for ADMIN and audited.
     */
    public record EntryBatchRequest(
            @NotNull(message = "Вкажіть, чи пакет атомарний.") Boolean atomic,
            @NotNull(message = "Вкажіть джерело запису.") EntrySource source,
            @Size(max = 500) String reason,
            @NotEmpty(message = "Немає жодної дії.") @Size(max = MAX_OPS, message = "Не більше 500 дій за раз.")
            List<@Valid @NotNull EntryOp> ops) {
    }

    /** Fields of a cell op that may be absent (unchanged) or {@code null} (cleared). */
    public enum OpField {
        BASE_VERSION, GRADE, MARK_CODE, COMMENT, LABEL_ID, OVERRIDE_REASON, COMMENT_PUBLIC
    }

    /**
     * One cell op. An absent field stays as it is; {@code null} clears it; {@code clear: true} deletes the cell.
     * {@code baseVersion}: the version the client saw ({@code null}: no cell then; absent: no check); a mismatch is
     * CONFLICT. {@code commentPublic}: the student sees the comment (DEC-16); absent keeps the flag, {@code null} or
     * {@code false} hides the comment; a cell without a comment never keeps it. A mutable bean (not a record) so the
     * presence of each field is known.
     */
    public static final class EntryOp {

        @NotNull
        private UUID opId;
        @NotNull
        private UUID columnId;
        @NotNull
        private UUID studentId;
        private Long baseVersion;
        private Integer grade;
        private String markCode;
        private String comment;
        private UUID labelId;
        private String overrideReason;
        private Boolean commentPublic;
        private boolean clear;
        private final Set<OpField> present = EnumSet.noneOf(OpField.class);

        public EntryOp() {
        }

        /** An op that sets (or clears) every value of the cell, e.g. a restore. */
        static EntryOp replacing(UUID opId, UUID columnId, UUID studentId, Integer grade, String markCode,
                                 String comment, UUID labelId, String overrideReason) {
            EntryOp op = new EntryOp();
            op.opId = opId;
            op.columnId = columnId;
            op.studentId = studentId;
            op.setGrade(grade);
            op.setMarkCode(markCode);
            op.setComment(comment);
            op.setLabelId(labelId);
            op.setOverrideReason(overrideReason);
            return op;
        }

        public boolean has(OpField field) {
            return present.contains(field);
        }

        public UUID getOpId() {
            return opId;
        }

        public void setOpId(UUID opId) {
            this.opId = opId;
        }

        public UUID getColumnId() {
            return columnId;
        }

        public void setColumnId(UUID columnId) {
            this.columnId = columnId;
        }

        public UUID getStudentId() {
            return studentId;
        }

        public void setStudentId(UUID studentId) {
            this.studentId = studentId;
        }

        public Long getBaseVersion() {
            return baseVersion;
        }

        public void setBaseVersion(Long baseVersion) {
            this.baseVersion = baseVersion;
            present.add(OpField.BASE_VERSION);
        }

        public Integer getGrade() {
            return grade;
        }

        public void setGrade(Integer grade) {
            this.grade = grade;
            present.add(OpField.GRADE);
        }

        public String getMarkCode() {
            return markCode;
        }

        public void setMarkCode(String markCode) {
            this.markCode = markCode;
            present.add(OpField.MARK_CODE);
        }

        public String getComment() {
            return comment;
        }

        public void setComment(String comment) {
            this.comment = comment;
            present.add(OpField.COMMENT);
        }

        public UUID getLabelId() {
            return labelId;
        }

        public void setLabelId(UUID labelId) {
            this.labelId = labelId;
            present.add(OpField.LABEL_ID);
        }

        public String getOverrideReason() {
            return overrideReason;
        }

        public void setOverrideReason(String overrideReason) {
            this.overrideReason = overrideReason;
            present.add(OpField.OVERRIDE_REASON);
        }

        public Boolean getCommentPublic() {
            return commentPublic;
        }

        public void setCommentPublic(Boolean commentPublic) {
            this.commentPublic = commentPublic;
            present.add(OpField.COMMENT_PUBLIC);
        }

        public boolean isClear() {
            return clear;
        }

        public void setClear(boolean clear) {
            this.clear = clear;
        }
    }

    public enum OpStatus {
        APPLIED, DUPLICATE, CONFLICT, REJECTED
    }

    public record OpProblem(String code, String detail) {
    }

    /**
     * The result of one op: {@code entry} the cell after it (APPLIED, DUPLICATE; {@code null} = no cell),
     * {@code current} the stored cell of a CONFLICT, {@code problem} why it was not applied.
     */
    public record EntryOpResult(UUID opId, OpStatus status, GradebookEntryDto entry, GradebookEntryDto current,
                                OpProblem problem) {
    }

    /**
     * {@code revision}: the gradebook's revision after the batch (unchanged when nothing was applied);
     * {@code warnings}: what the teacher may have mistyped or overlooked, never a refusal (lane 3-1a).
     */
    public record EntryBatchResponse(long revision, List<EntryOpResult> results, List<BatchWarningDto> warnings) {

        public EntryBatchResponse {
            results = List.copyOf(results);
            warnings = warnings == null ? List.of() : List.copyOf(warnings);
        }

        public EntryBatchResponse(long revision, List<EntryOpResult> results) {
            this(revision, results, List.of());
        }
    }

    /**
     * A non-blocking hint about an op (lane 3-1a): {@code REPEATED_DIGIT} (55 on a 5-point scale: the op is refused
     * as out of scale, {@code suggestion} 5 is what was likely meant), {@code PAIR_CANCELLED} (a value in a pair a
     * change cancelled), {@code STUDENT_ON_LEAVE} (a value for a student on academic leave today).
     */
    public record BatchWarningDto(UUID opId, UUID columnId, UUID studentId, String code, String detail,
                                  Integer suggestion) {
    }

    /**
     * An own column, or the colour of any column. Own columns (not LESSON) need {@code title} and {@code date}; a
     * PUT that carries none of the descriptive fields (title, short title, date, subgroup, label, counts in average)
     * changes only the colour, for any kind; a LESSON column accepts only that. {@code colour}: a palette token;
     * absent ({@code null}) keeps the colour, blank removes it together with its meaning. {@code colourMeaning}: the
     * legend text; absent keeps it, blank removes it. {@code version} on PUT; {@code reason} required for ADMIN.
     */
    public record ColumnRequest(
            @NotNull ColumnKind kind,
            @Size(max = 100) String title,
            @Size(max = 20) String shortTitle,
            LocalDate date,
            @Min(0) @Max(20) Integer subgroupNumber,
            UUID labelId,
            Boolean countsInAverage,
            Long version,
            @Size(max = 500) String reason,
            @Size(max = 16) String colour,
            @Size(max = ColumnColours.MEANING_MAX, message = "Пояснення кольору — не більше 100 символів.")
            String colourMeaning) {
    }

    /** One audit row (newest first). {@code before}/{@code after}: cell values, a slot (MOVE) or a configuration. */
    public record AuditDto(UUID id, Instant at, String actor, AuditOp op, UUID columnId, UUID studentId,
                           JsonNode before, JsonNode after, String reason, EntrySource source) {
    }

    /** Restores the cell to the value before an audited change (a new audited write). */
    public record RestoreRequest(@Size(max = 500) String reason) {
    }

    /**
     * A label on a student. {@code wholeGroup}: in every gradebook of the group (otherwise only in this one);
     * {@code validFrom} defaults to the semester start. {@code studentId} and {@code wholeGroup} are fixed after
     * creation.
     */
    public record StudentLabelRequest(
            UUID studentId,
            @NotNull UUID labelId,
            Boolean wholeGroup,
            LocalDate validFrom,
            LocalDate validTo,
            Long version,
            @Size(max = 500) String reason) {
    }

    /** The owner's subgroups of the gradebook's discipline ({@code subgroupNumber} null = out of the split). */
    public record SubgroupsRequest(
            LocalDate from,
            @NotEmpty @Size(max = MAX_OPS) List<@Valid @NotNull SubgroupItem> items,
            @Size(max = 500) String reason) {
    }

    public record SubgroupItem(@NotNull UUID studentId, @Min(1) @Max(20) Integer subgroupNumber) {
    }

    /** A subgroup row of the discipline; the shape of the admin's {@code SubgroupAssignmentDto}. */
    public record SubgroupAssignmentDto(UUID id, UUID studentId, UUID semesterId, GroupRef group,
                                        DisciplineRef discipline, int subgroupNumber, LocalDate validFrom,
                                        LocalDate validTo) {
    }
}
