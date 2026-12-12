package ua.vtc.rozklad.core.curator.internal;

import jakarta.validation.Valid;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import ua.vtc.rozklad.core.curator.AbsenceLevel;
import ua.vtc.rozklad.core.curator.CuratorNote;
import ua.vtc.rozklad.core.curator.RiskRules;
import ua.vtc.rozklad.core.curator.ThresholdScope;
import ua.vtc.rozklad.core.curator.internal.CuratorDtos.DisciplineDto;
import ua.vtc.rozklad.core.curator.internal.CuratorDtos.GroupDto;
import ua.vtc.rozklad.core.curator.internal.CuratorDtos.HoursDto;
import ua.vtc.rozklad.core.curator.internal.CuratorDtos.RiskDto;
import ua.vtc.rozklad.core.curator.internal.CuratorDtos.SemesterDto;
import ua.vtc.rozklad.core.curator.internal.CuratorDtos.StudentDto;
import ua.vtc.rozklad.core.curator.internal.CuratorDtos.ThresholdsDto;
import ua.vtc.rozklad.core.journal.GradeScale;

/**
 * Bodies of the curator's second wave (C-04 grades, C-05 student card, notes and group labels, C-06 risks) under
 * {@code /api/me/curator/**} and the rule preview {@code POST /api/admin/curator/rules/preview}.
 */
public final class CuratorInsightDtos {

    private CuratorInsightDtos() {
    }

    // ------------------------------------------------------------------ grades (C-04)

    /** A gradebook of the group: a column of the grades summary. Grades are in its {@code scale}. */
    public record GradeDisciplineDto(UUID gradebookId, UUID disciplineId, String shortName, String name,
                                     GradeScale scale) {
    }

    /**
     * A student's grades in one gradebook.
     *
     * @param average           the row average in the gradebook's scale (the journal's rules), {@code null} without
     *                          counted grades
     * @param averageFive       the average on five points after the college's rating conversion
     * @param lastControlPeriod the latest КП value, in the gradebook's scale
     * @param twos              unsatisfactory grades of the scale
     * @param notCertified      «на» cells
     */
    public record GradeCellDto(BigDecimal average, BigDecimal averageFive, int gradedCount,
                               BigDecimal lastControlPeriod, int twos, int notCertified) {
    }

    /**
     * A row of the summary; {@code cells} are aligned with {@link GroupGradesDto#disciplines()} and {@code null}
     * where the student has no cell in that gradebook.
     *
     * @param active      in the group on {@code asOf}
     * @param averageFive the mean of the row's five-point averages, two decimals HALF_UP
     */
    public record GradesRowDto(StudentDto student, boolean active, List<GradeCellDto> cells, BigDecimal averageFive,
                               int twos, int notCertified) {
    }

    /**
     * {@code GET /api/me/curator/groups/{groupId}/grades?semesterId}: students × gradebooks of the semester.
     *
     * @param disciplineAverages the mean of the students' averages per column (own scale), aligned with the columns
     * @param averageFive        the mean of the rows' five-point averages
     */
    public record GroupGradesDto(GroupDto group, SemesterDto semester, LocalDate asOf,
                                 List<GradeDisciplineDto> disciplines, List<GradesRowDto> rows,
                                 List<BigDecimal> disciplineAverages, BigDecimal averageFive) {
    }

    // ------------------------------------------------------------------ risks (C-06)

    /**
     * Why a student is at risk. {@code discipline} is set for TWOS, NOT_CERTIFIED and AVERAGE; {@code text} is the
     * Ukrainian sentence the UI shows («СТП: 3 незадовільні оцінки (поріг — 2)»).
     */
    public record RiskReasonDto(RiskRules.Rule rule, DisciplineDto discipline, BigDecimal value,
                                BigDecimal threshold, String text) {
    }

    /** A label on the student, as a chip of the student list. */
    public record LabelChipDto(UUID id, UUID labelId, String name, String colorToken, boolean groupWide) {
    }

    /**
     * A row of the risk list (the curator's student list).
     *
     * @param measuredHours the unexcused hours the absence level was measured on
     * @param noteCount     the curator's notes about the student in this group
     */
    public record StudentRiskDto(StudentDto student, boolean active, boolean atRisk, List<RiskReasonDto> reasons,
                                 int measuredHours, AbsenceLevel level, int noteCount, List<LabelChipDto> labels) {
    }

    /**
     * The rules a risk read was computed with. {@code debtsKnown}: the DEBTS rule is evaluated (false until the
     * journal has debts, lane 4-2a).
     */
    public record RiskRulesDto(long version, ThresholdsDto thresholds, RiskDto risk, boolean debtsKnown) {
    }

    /**
     * {@code GET /api/me/curator/groups/{groupId}/risks?semesterId}: every student of the group in the semester, in
     * roster order, with the reasons that fire.
     *
     * @param byRule students for whom each rule fires (a student may count under several)
     */
    public record GroupRisksDto(GroupDto group, SemesterDto semester, LocalDate asOf, RiskRulesDto rules,
                                int students, int atRisk, Map<RiskRules.Rule, Integer> byRule,
                                List<StudentRiskDto> rows) {
    }

    /** {@code POST /api/admin/curator/rules/preview}: the rule values being edited (no version: nothing is saved). */
    public record RulesDraft(
            @NotNull @Min(value = 1, message = "Від 1 до 999 годин.") @Max(value = 999, message = "Від 1 до 999 годин.")
            Integer absenceWarnHours,
            @NotNull @Min(value = 2, message = "Від 2 до 1000 годин.")
            @Max(value = 1000, message = "Від 2 до 1000 годин.") Integer absenceCriticalHours,
            @NotNull ThresholdScope thresholdScope,
            @NotNull @Valid RiskDto risk) {
    }

    /**
     * How many students of the active groups the draft rules put at risk in the semester (the live count of the
     * rule editor).
     */
    public record RulesPreviewDto(SemesterDto semester, LocalDate asOf, int groups, int students, int atRisk,
                                  Map<RiskRules.Rule, Integer> byRule, boolean debtsKnown) {
    }

    // ------------------------------------------------------------------ student card (C-05)

    /** The student's absences over the semester (every group they were in, DEC-20) and their level. */
    public record AttendanceSummaryDto(HoursDto hours, int measuredHours, AbsenceLevel level) {
    }

    /** One gradebook of the card; {@code grades} {@code null} without any cell. */
    public record CardGradeDto(GradeDisciplineDto discipline, GradeCellDto grades) {
    }

    public record RiskSummaryDto(boolean atRisk, List<RiskReasonDto> reasons, boolean debtsKnown) {
    }

    /**
     * {@code GET /api/me/curator/students/{studentId}?semesterId}: the student in their latest group of the semester
     * the caller curates (any group for an admin).
     */
    public record StudentCardDto(StudentDto student, GroupDto group, SemesterDto semester, LocalDate asOf,
                                 ThresholdsDto thresholds, AttendanceSummaryDto attendance,
                                 List<CardGradeDto> grades, RiskSummaryDto risk, List<StudentLabelDto> labels,
                                 List<NoteDto> notes) {
    }

    // ------------------------------------------------------------------ notes (C-05, DEC-22)

    /** {@code mine}: written by the caller. The body is personal: shown only to the group's curator and admins. */
    public record NoteDto(UUID id, UUID studentId, UUID groupId, String body, String createdBy, Instant createdAt,
                          String updatedBy, Instant updatedAt, boolean mine, long version) {
    }

    /** {@code GET …/groups/{groupId}/students/{studentId}/notes}, the latest first. */
    public record NotesDto(StudentDto student, GroupDto group, List<NoteDto> items) {
    }

    /** {@code POST …/students/{studentId}/notes}, {@code PUT …/notes/{noteId}} (with {@code If-Match}). */
    public record NoteWrite(
            @NotBlank(message = "Напишіть текст нотатки.")
            @Size(max = CuratorNote.BODY_MAX, message = "Нотатка — до 2000 символів.") String body) {
    }

    // ------------------------------------------------------------------ group labels (C-05)

    /** A STUDENT label of the dictionary the caller may put ({@code own}: the curator's own label). */
    public record LabelOptionDto(UUID id, String name, String meaning, String colorToken, boolean visibleToStudent,
                                 boolean own) {
    }

    /**
     * A label on a student of the group. {@code groupWide} labels stand in every gradebook of the group and are
     * {@code editable} here; a label of one gradebook ({@code discipline} set) is the teacher's and read-only.
     */
    public record StudentLabelDto(UUID id, StudentDto student, UUID labelId, String name, String meaning,
                                  String colorToken, boolean visibleToStudent, boolean groupWide,
                                  DisciplineDto discipline, LocalDate validFrom, LocalDate validTo,
                                  boolean editable, long version) {
    }

    /** {@code GET /api/me/curator/groups/{groupId}/labels?semesterId}. */
    public record GroupLabelsDto(GroupDto group, SemesterDto semester, List<LabelOptionDto> options,
                                 List<StudentLabelDto> items) {
    }

    /** {@code POST …/groups/{groupId}/labels}: {@code validFrom} {@code null} = the semester start. */
    public record LabelCreate(
            @NotNull(message = "Оберіть студента.") UUID studentId,
            @NotNull(message = "Оберіть мітку.") UUID labelId,
            UUID semesterId,
            LocalDate validFrom,
            LocalDate validTo) {
    }

    /** {@code PUT …/groups/{groupId}/labels/{id}} with {@code If-Match}; the student never changes. */
    public record LabelUpdate(
            @NotNull(message = "Оберіть мітку.") UUID labelId,
            UUID semesterId,
            LocalDate validFrom,
            LocalDate validTo) {
    }
}
