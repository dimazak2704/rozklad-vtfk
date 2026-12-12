package ua.vtc.rozklad.core.journal.internal;

import jakarta.validation.Valid;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
import ua.vtc.rozklad.core.journal.ColumnKind;
import ua.vtc.rozklad.core.journal.ColumnState;
import ua.vtc.rozklad.core.journal.ControlPeriodStatus;
import ua.vtc.rozklad.core.journal.GradeScale;
import ua.vtc.rozklad.core.journal.internal.controlperiod.ControlPeriodCalculator.Exclusion;
import ua.vtc.rozklad.core.journal.internal.controlperiod.ControlPeriodCalculator.Skip;
import ua.vtc.rozklad.core.journal.internal.controlperiod.ControlPeriodSettings;
import ua.vtc.rozklad.core.journal.internal.controlperiod.Rounding;
import ua.vtc.rozklad.core.journal.internal.controlperiod.SourceMode;

/** DTOs of {@code /api/me/journal/columns/{columnId}/computation}: a control period (КП) column (J-01). */
public final class ControlPeriodDtos {

    /** The longest override reason ({@code journal_entry.override_reason}). */
    public static final int OVERRIDE_REASON_MAX = 300;

    private ControlPeriodDtos() {
    }

    /**
     * How a КП column is computed and what it gives every student.
     *
     * @param number      the КП's order in the group's semester (КП1, КП2, …)
     * @param periodTitle the calendar period's title
     * @param detached    the calendar period is gone or no longer applies to the group: read-only, last bounds kept
     * @param editable    the caller may change the configuration and the overrides now (owner or ADMIN, not
     *                    detached)
     * @param overridable the students whose value the caller may override (an owner of some subgroups only their
     *                    students, D-F2); empty when not {@code editable}
     * @param version     the configuration's version for the PUT (409 when stale)
     * @param columns     every column of the gradebook the КП may count, in grid order, with whether it counts
     * @param students    every student with something to show, by student id
     */
    public record ComputationDto(UUID columnId, UUID gradebookId, int number, String title, String periodTitle,
                                 LocalDate startsOn, LocalDate endsOn, boolean detached, SourceMode mode,
                                 List<ColumnKind> includeKinds, Rounding rounding, int decimals, int minGrades,
                                 GradeScale scale, boolean editable, boolean writeNeedsReason,
                                 List<UUID> overridable, long version, List<SourceColumnDto> columns,
                                 List<StudentComputationDto> students) {
    }

    /**
     * A column as a source of the КП: {@code included} it counts; otherwise {@code exclusion} says why not.
     * {@code ticked}: the teacher's own choice ({@code true} ticked, {@code false} unticked, {@code null} the mode
     * decides).
     */
    public record SourceColumnDto(UUID id, ColumnKind kind, ColumnState state, LocalDate date, Integer pair,
                                  String title, String shortTitle, boolean countsInAverage, boolean included,
                                  Exclusion exclusion, Boolean ticked) {
    }

    /**
     * One student's КП with its breakdown («4 = (5+4+3+4)/4 = 4,00 → 4»).
     *
     * @param value       what the КП shows: the override, else the computed value ({@code null}: «н/а»)
     * @param computed    the rounded mean ({@code null} with too few values), also under an override
     * @param average     the exact mean to two decimals, half up ({@code null} without values)
     * @param used        the counted cells in grid order
     * @param skipped     cells of source columns that added nothing (a «н», a comment only)
     * @param override    the hand-set value ({@code null}: none)
     * @param entryId     the КП cell, {@code null} without one
     * @param entryVersion its version: the {@code baseVersion} of an override change ({@code null}: no cell)
     */
    public record StudentComputationDto(UUID studentId, ControlPeriodStatus status, BigDecimal value,
                                        BigDecimal computed, BigDecimal average, List<UsedDto> used,
                                        List<SkippedDto> skipped, OverrideDto override, UUID entryId,
                                        Long entryVersion) {
    }

    public record UsedDto(UUID columnId, BigDecimal value) {
    }

    public record SkippedDto(UUID columnId, Skip reason) {
    }

    /** {@code reason} {@code null} only for an override written before reasons were required. */
    public record OverrideDto(int grade, String reason) {
    }

    /**
     * {@code PUT /api/me/journal/columns/{columnId}/computation}: the whole configuration (the version of the GET)
     * and, optionally, override changes of some students.
     *
     * @param includeKinds the kinds PERIOD_AUTO counts (never CONTROL_PERIOD)
     * @param marked       the teacher's ticks: replaces the stored ones as a whole ({@code null} = none)
     * @param overrides    changes of some students' hand-set values; students not listed keep theirs
     * @param reason       required for ADMIN (audited)
     */
    public record ComputationRequest(
            @NotNull(message = "Вкажіть версію налаштувань.") Long version,
            @NotNull(message = "Вкажіть, які стовпці рахувати.") SourceMode mode,
            @NotNull(message = "Вкажіть види стовпців.") List<@NotNull ColumnKind> includeKinds,
            @NotNull(message = "Вкажіть округлення.") Rounding rounding,
            @NotNull(message = "Вкажіть кількість знаків після коми.")
            @Min(value = 0, message = "Знаків після коми — 0 або 1.")
            @Max(value = 1, message = "Знаків після коми — 0 або 1.") Integer decimals,
            @NotNull(message = "Вкажіть найменшу кількість оцінок.")
            @Min(value = 1, message = "Найменша кількість оцінок — від 1 до 50.")
            @Max(value = ControlPeriodSettings.MIN_GRADES_MAX,
                    message = "Найменша кількість оцінок — від 1 до 50.") Integer minGrades,
            @Size(max = 500, message = "Не більше 500 позначених стовпців.") List<@Valid @NotNull SourceMark> marked,
            @Size(max = 200, message = "Не більше 200 ручних значень за раз.")
            List<@Valid @NotNull OverrideChange> overrides,
            @Size(max = 500) String reason) {
    }

    /** A column the teacher ticked ({@code included = true}) or unticked ({@code false}). */
    public record SourceMark(@NotNull(message = "Вкажіть стовпець.") UUID columnId,
                             @NotNull(message = "Вкажіть, чи рахувати стовпець.") Boolean included) {
    }

    /**
     * A hand-set value of one student: {@code grade} with a {@code reason} sets it, {@code grade} {@code null}
     * removes it (the computed value shows again). {@code baseVersion}: the КП cell's version from the GET
     * ({@code null}: no cell yet); another one is 409.
     */
    public record OverrideChange(
            @NotNull(message = "Вкажіть студента.") UUID studentId,
            Integer grade,
            @Size(max = OVERRIDE_REASON_MAX, message = "Причина — не більше 300 символів.") String reason,
            Long baseVersion) {
    }
}
