package ua.vtc.rozklad.core.rating.internal;

import jakarta.validation.Valid;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import ua.vtc.rozklad.core.catalog.DisciplineRef;
import ua.vtc.rozklad.core.catalog.GroupRef;
import ua.vtc.rozklad.core.journal.RatingConversion;
import ua.vtc.rozklad.core.rating.RatingScheme;

/** Request and response bodies of {@code /api/admin/rating/**}. */
public final class RatingDtos {

    private RatingDtos() {
    }

    /**
     * {@code GET/PUT /api/admin/rating/scheme}.
     *
     * @param conversion   the journal's 12/100 → 5 table the formula applies first (read only here; edited in the
     *                     journal settings)
     * @param fivePointMax the scale every grade is on when it enters the formula
     */
    public record SchemeDto(RatingScheme scheme, RatingConversion conversion, int fivePointMax, long version,
                            Instant updatedAt, String updatedBy) {
    }

    /** {@code PUT /api/admin/rating/scheme}: the whole formula with the {@code version} it was read at. */
    public record SchemeUpdate(@NotNull RatingScheme scheme, @NotNull Long version) {
    }

    /**
     * {@code GET/PUT /api/admin/rating/coefficients}: every discipline of the cohort's gradebooks in the semester
     * plus every stored one, by name.
     *
     * @param groups             the specialty's groups of that course
     * @param previous           the latest earlier semester with coefficients for this specialty and course
     *                           («скопіювати з попереднього»); {@code null} without one
     * @param defaultCoefficient what a discipline without a row weighs
     */
    public record CoefficientsDto(SemesterView semester, SpecialtyView specialty, int course, List<GroupRef> groups,
                                  SemesterView previous, BigDecimal defaultCoefficient, List<CoefficientRow> rows) {
    }

    /**
     * One discipline.
     *
     * @param coefficient         the stored coefficient, otherwise the default
     * @param version             the row's version; {@code null} when it is not stored (send it back as is)
     * @param previousCoefficient the coefficient in {@code previous}; {@code null} when it had none
     * @param inGradebooks        the cohort has a gradebook of it this semester
     */
    public record CoefficientRow(DisciplineRef discipline, BigDecimal coefficient, boolean stored, Long version,
                                 BigDecimal previousCoefficient, boolean inGradebooks, Instant updatedAt,
                                 String updatedBy) {
    }

    /** {@code PUT /api/admin/rating/coefficients}: only the listed disciplines change. */
    public record CoefficientsUpdate(@NotNull @Size(max = 300) List<@NotNull @Valid CoefficientChange> rows) {
    }

    /**
     * @param coefficient the new coefficient (above 0, at most 10, three decimals); {@code null} removes the row,
     *                    so the discipline weighs the default again
     * @param version     the row version that was read; {@code null} when no row was stored
     */
    public record CoefficientChange(@NotNull UUID disciplineId, BigDecimal coefficient, Long version) {
    }

    public record SemesterView(UUID id, String name) {
    }

    public record SpecialtyView(UUID id, String code, String letters, String name) {
    }
}
