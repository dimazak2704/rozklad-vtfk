package ua.vtc.rozklad.core.journal.internal.finals;

import jakarta.validation.Valid;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
import ua.vtc.rozklad.core.journal.GradeScale;
import ua.vtc.rozklad.core.journal.JournalDebts;
import ua.vtc.rozklad.core.journal.JournalFinals.Control;
import ua.vtc.rozklad.core.journal.JournalFinals.Status;
import ua.vtc.rozklad.core.journal.internal.GradebookDtos.StudentNameDto;
import ua.vtc.rozklad.core.journal.internal.controlperiod.Rounding;
import ua.vtc.rozklad.core.journal.internal.finals.WeightedAverageCalculator.Note;

/**
 * DTOs of the finals (lane 3-1a, J-03, J-04): the final formula, the finals of a gradebook (also inside
 * {@code GradebookDto.finals}), the closing of the statement and the retake of a debt. The web's types follow these.
 */
public final class FinalsDtos {

    public static final int REASON_MAX = 500;

    private FinalsDtos() {
    }

    // ---- formula ----

    /** One КП's weight in KP_WEIGHTED (by the КП's number in the semester). */
    public record KpWeightDto(@NotNull(message = "Вкажіть номер КП.") Integer number,
                              @NotNull(message = "Вкажіть вагу КП.") BigDecimal weight) {
    }

    /**
     * A final formula as a dialog shows it.
     *
     * @param scope       where it is stored: COLLEGE (the default, also what a gradebook without its own inherits)
     *                    or GRADEBOOK (the gradebook's own)
     * @param controlForm the control form set on the gradebook's own formula ({@code null}: the load's)
     * @param loadControl the control form the gradebook's load gives ({@code null} for the college's formula)
     * @param control     what the finals use: {@code controlForm}, otherwise {@code loadControl}
     * @param version     the optimistic lock of the PUT: the gradebook's version for a gradebook's formula, the
     *                    college row's for the college's
     * @param pinned      a close pinned the formula on the gradebook (an admin's reopen unpins it)
     */
    public record FinalFormulaDto(FormulaScope scope, FinalPreset preset, List<KpWeightDto> kpWeights,
                                  BigDecimal examWeight, Rounding rounding, Control controlForm, Control loadControl,
                                  Control control, boolean pinned, String updatedBy, Instant updatedAt,
                                  long version) {
    }

    /**
     * {@code PUT …/final-formula}. {@code inherit = true} (gradebook only) drops the gradebook's own formula: it
     * follows the college's again. {@code controlForm} only on a gradebook ({@code null}: the load's). ADMIN writes a
     * gradebook's formula with a reason.
     */
    public record FinalFormulaRequest(FinalPreset preset, @Valid @Size(max = 20) List<@NotNull KpWeightDto> kpWeights,
                                      BigDecimal examWeight, Rounding rounding, Control controlForm,
                                      Boolean inherit, @NotNull(message = "Вкажіть версію.") Long version,
                                      @Size(max = REASON_MAX) String reason) {
    }

    // ---- finals ----

    /** One part of a final's formula, with its normalised weight. */
    public record FinalTermDto(String key, String label, UUID columnId, BigDecimal value, BigDecimal weight,
                               Note note) {
    }

    /** The debt a closed statement opened for the student. */
    public record DebtRefDto(UUID id, JournalDebts.Status status, JournalDebts.Reason reason, Integer gradeAtClose,
                             LocalDate dueDate, int attempts, Integer lastAttemptGrade, Integer liquidatedGrade,
                             LocalDate liquidatedOn, long version) {
    }

    /**
     * One student's final.
     *
     * @param value       the final in the gradebook's scale ({@code null}: not certified or incomplete)
     * @param display     what the statement shows: the grade, «зар»/«нз», «на»; {@code null} while incomplete
     * @param exact       the formula's exact mean behind it ({@code null}: incomplete)
     * @param explanation the formula in words, «КП1 4 ×0,5 + КП2 5 ×0,5 = 4,5 → 5» (always the formula's, also
     *                    behind an override, a retake or «на»)
     * @param missing     the keys of the parts without a value yet
     * @param reason      why the value is not the formula's: the override's reason, the retake
     * @param fallback    the КП part fell back to the row average (no КП, or none with a weight)
     */
    public record FinalValueDto(UUID studentId, UUID columnId, BigDecimal value, String display, Status status,
                                Boolean passed, BigDecimal computed, BigDecimal exact, String explanation,
                                List<FinalTermDto> terms, List<String> missing, String reason, boolean fallback,
                                DebtRefDto debt) {
    }

    /**
     * The finals' state of a gradebook.
     *
     * @param finalColumnId the SEMESTER_FINAL column ({@code null}: the column sync has not made it yet)
     * @param examColumnId  the EXAM column ({@code null}: none)
     * @param version       the gradebook's version: what the close and the reopen ({@code If-Match}) send
     */
    public record FinalsStateDto(Control control, GradeScale scale, FinalFormulaDto formula, UUID finalColumnId,
                                 UUID examColumnId, boolean closed, Instant closedAt, String closedBy,
                                 int openDebts, int liquidatedDebts, long version) {
    }

    /** {@code GET …/finals}: the state, the finals of the roster on the final's date and the closing log. */
    public record FinalsDto(FinalsStateDto state, List<StudentNameDto> students, List<FinalValueDto> finals,
                            List<CloseLogDto> log, long revision) {
    }

    /** A row of the closing log. */
    public record CloseLogDto(FinalsStore.CloseAction action, Instant at, String actor, String reason,
                              int debtsOpened, int debtsWithdrawn) {
    }

    // ---- closing ----

    /** How a checklist item weighs: a blocker stops the close, a warning needs {@code confirmWarnings}. */
    public enum Severity {
        BLOCKER,
        WARNING
    }

    /**
     * One check before the statement closes.
     *
     * @param code       FINALS_MISSING (blocker), UNFILLED_PAIRS, PAIRS_AHEAD, OVERRIDES, DEBTS (warnings)
     * @param studentIds the students it concerns (FINALS_MISSING, OVERRIDES, DEBTS)
     * @param columnIds  the columns it concerns (UNFILLED_PAIRS, PAIRS_AHEAD)
     */
    public record ChecklistItemDto(String code, Severity severity, int count, String detail, List<UUID> studentIds,
                                   List<UUID> columnIds) {
    }

    /**
     * {@code POST …/close}. {@code dryRun}: only the checklist, nothing changes. {@code confirmWarnings}: close
     * despite the warnings. {@code version}: the gradebook's version ({@link FinalsStateDto#version}).
     */
    public record CloseRequest(@NotNull(message = "Вкажіть версію.") Long version, Boolean dryRun,
                               Boolean confirmWarnings, @Size(max = REASON_MAX) String reason) {
    }

    /** What the close did (or would do: {@code closed = false} for a dry run). */
    public record CloseResultDto(boolean closed, List<ChecklistItemDto> checklist, int debtsOpened,
                                 int debtsWithdrawn, Instant closedAt, String closedBy, long revision,
                                 long version) {
    }

    /** {@code POST /api/admin/journal/gradebooks/{id}/reopen} with {@code If-Match: <version>}. */
    public record ReopenRequest(@Size(max = REASON_MAX) String reason) {
    }

    /** What the reopen did. */
    public record ReopenResultDto(boolean closed, long revision, long version) {
    }

    // ---- debts ----

    /**
     * {@code POST …/debts/{debtId}/retake}: the retake's grade and date ({@code null}: today) with the debt's
     * version; ADMIN with a reason.
     */
    public record RetakeRequest(@NotNull(message = "Вкажіть оцінку перескладання.") Integer grade,
                                LocalDate on, @NotNull(message = "Вкажіть версію.") Long version,
                                @Size(max = REASON_MAX) String reason) {
    }

    /** A debt after a retake or a deadline change. */
    public record DebtDto(UUID id, UUID gradebookId, UUID studentId, JournalDebts.Status status,
                          JournalDebts.Reason reason, Control control, GradeScale scale, Integer gradeAtClose,
                          Instant openedAt, LocalDate dueDate, int attempts, Integer lastAttemptGrade,
                          Integer liquidatedGrade, LocalDate liquidatedOn, long version) {

        public static DebtDto of(JournalDebts.Debt debt) {
            return new DebtDto(debt.id(), debt.gradebookId(), debt.studentId(), debt.status(), debt.reason(),
                    debt.control(), debt.scale(), debt.gradeAtClose(), debt.openedAt(), debt.dueDate(),
                    debt.attempts(), debt.lastAttemptGrade(), debt.liquidatedGrade(), debt.liquidatedOn(),
                    debt.version());
        }
    }
}
