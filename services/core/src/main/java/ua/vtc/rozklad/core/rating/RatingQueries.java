package ua.vtc.rozklad.core.rating;

import java.util.UUID;

/**
 * Read API of the rating module for other modules (reports, cabinet): the formula and the coefficients; official
 * places and published snapshots are added by the lanes that deliver them (4-1a). Implementations live in
 * {@code rating.internal}. Callers do their own access checks.
 */
public interface RatingQueries {

    /** The college's current rating formula. One statement. */
    RatingScheme scheme();

    /**
     * The coefficients of the semester × specialty × course (read by the statement builder, 4-2a): the stored ones
     * and 1.0 for every other discipline. One statement; unknown ids give no stored coefficients.
     */
    RatingCoefficients coefficient(UUID semesterId, UUID specialtyId, int course);
}
