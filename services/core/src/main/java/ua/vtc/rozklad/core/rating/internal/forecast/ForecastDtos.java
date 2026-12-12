package ua.vtc.rozklad.core.rating.internal.forecast;

import jakarta.validation.Valid;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
import ua.vtc.rozklad.core.catalog.DisciplineRef;
import ua.vtc.rozklad.core.contingent.Funding;
import ua.vtc.rozklad.core.rating.RatingCandidate.Kind;
import ua.vtc.rozklad.core.rating.RatingResult.Exclusion;
import ua.vtc.rozklad.core.rating.RatingResult.Note;
import ua.vtc.rozklad.core.rating.internal.forecast.Predictions.Source;

/** Bodies of {@code /api/student/me/rating} and its simulation (S-08). Numbers are unrounded; lists round them. */
public final class ForecastDtos {

    /** What the page must show next to every number: it is a forecast, not the official rating. */
    public static final String LABEL = "прогноз";

    private ForecastDtos() {
    }

    /**
     * The student's own rating forecast for a semester.
     *
     * @param label           always {@value #LABEL}
     * @param asOf            the day the forecast is for (today inside the semester, else its nearer end)
     * @param funding         the student's funding that day; {@code null} when none is recorded (then the
     *                        forecast does not judge it)
     * @param fundingEligible the funding takes part in the scholarship ranking; {@code null} when unknown
     */
    public record ForecastDto(SemesterView semester, String label, LocalDate asOf, SchemeView scheme,
                              ScoreView score, Funding funding, Boolean fundingEligible, ExtrasView extras,
                              List<DisciplineForecast> disciplines) {
    }

    public record SemesterView(UUID id, String name, LocalDate startsOn, LocalDate endsOn) {
    }

    /** What the formula allows: the academic part for an average of 5, the extra cap, the total cap, decimals. */
    public record SchemeView(BigDecimal academicMax, BigDecimal extraCap, BigDecimal totalCap, int decimals) {
    }

    /**
     * @param average    five-point weighted average; {@code null} when nothing counts
     * @param extraRaw   approved extra points (or the simulated ones) before the cap
     * @param admitted   no exclusion (on the forecast's data)
     * @param exclusions why the student would stay out of the ranking
     */
    public record ScoreView(BigDecimal average, BigDecimal academic, BigDecimal extraRaw, BigDecimal extraApplied,
                            BigDecimal total, boolean admitted, List<Exclusion> exclusions) {
    }

    /**
     * @param approved     points of approved claims in the semester, before the cap
     * @param pending      points of claims waiting for the curator (not counted)
     * @param pendingCount claims waiting for the curator
     */
    public record ExtrasView(BigDecimal approved, BigDecimal pending, int pendingCount) {
    }

    /**
     * One discipline.
     *
     * @param value     the unrounded basis in the gradebook's scale ({@code null} without one)
     * @param grade     the predicted (or simulated) whole grade; {@code null} unless {@code kind} is GRADE
     * @param fivePoint what counts on the five-point scale; {@code null} when left out
     * @param weighted  {@code fivePoint × coefficient}; {@code null} when left out
     */
    public record DisciplineForecast(UUID gradebookId, DisciplineRef discipline, String scale, int scaleMin,
                                     int scaleMax, Source source, BigDecimal value, Kind kind, Integer grade,
                                     BigDecimal fivePoint, BigDecimal coefficient, BigDecimal weighted, Note note) {
    }

    /**
     * {@code POST /api/student/me/rating/simulate}: «what if» for the student's own disciplines only.
     *
     * @param grades      whole grades to try instead of the predicted ones (gradebooks of the forecast only)
     * @param extraPoints extra points to try instead of the approved ones (0..1000); {@code null}: the approved
     * @param target      the score to reach for «найкоротший шлях»; {@code null}: no path
     */
    public record SimulationRequest(UUID semesterId, @Size(max = 60) List<@NotNull @Valid GradeChange> grades,
                                    BigDecimal extraPoints, BigDecimal target) {
    }

    public record GradeChange(@NotNull UUID gradebookId, @NotNull Integer grade) {
    }

    /** The forecast with the tried values and, when a target was given, the shortest path to it. */
    public record SimulationDto(ForecastDto forecast, PathDto path) {
    }

    /**
     * @param reachable raising grades can reach the target
     * @param admitted  the student would be admitted after the steps
     * @param blockers  exclusions raising grades cannot fix
     * @param total     the score after the steps
     */
    public record PathDto(BigDecimal target, boolean reachable, boolean admitted, List<Exclusion> blockers,
                          BigDecimal total, List<StepDto> steps) {
    }

    /** Raise the discipline from {@code fromGrade} to {@code toGrade} (its gradebook's scale). */
    public record StepDto(UUID gradebookId, DisciplineRef discipline, String scale, int fromGrade, int toGrade) {
    }
}
