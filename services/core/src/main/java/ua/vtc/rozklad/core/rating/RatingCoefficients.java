package ua.vtc.rozklad.core.rating;

import java.math.BigDecimal;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;

/**
 * The rating coefficients of one semester × specialty × course: the stored ones by discipline, 1.0 for the rest.
 *
 * @param stored coefficients the admin set, by discipline id
 */
public record RatingCoefficients(UUID semesterId, UUID specialtyId, int course, Map<UUID, BigDecimal> stored) {

    /** A discipline without a stored coefficient weighs this much. */
    public static final BigDecimal DEFAULT = BigDecimal.ONE;

    public RatingCoefficients {
        Objects.requireNonNull(semesterId, "semesterId");
        Objects.requireNonNull(specialtyId, "specialtyId");
        stored = Map.copyOf(stored);
    }

    /** The coefficient of the discipline: the stored one, otherwise {@link #DEFAULT}. */
    public BigDecimal of(UUID disciplineId) {
        return stored.getOrDefault(disciplineId, DEFAULT);
    }
}
