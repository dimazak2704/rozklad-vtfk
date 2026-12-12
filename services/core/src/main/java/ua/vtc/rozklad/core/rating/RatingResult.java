package ua.vtc.rozklad.core.rating;

import java.math.BigDecimal;
import java.util.List;
import java.util.UUID;
import ua.vtc.rozklad.core.contingent.Funding;
import ua.vtc.rozklad.core.journal.GradeScale;

/**
 * The ranking of {@link RatingCalculator#rank}: admitted students by place, then the others by score.
 *
 * @param limits scholarship places counted from the scheme
 * @param rows   admitted rows first (by place), then the rest (by total, then id)
 */
public record RatingResult(Limits limits, List<Row> rows) {

    public RatingResult {
        rows = List.copyOf(rows);
    }

    /** Which scholarship the place falls into. */
    public enum Allotment {
        /** Inside the special-achievements limit. */
        SPECIAL,
        /** Inside the scholarship limit. */
        REGULAR,
        /** Beyond the limits, or not admitted. */
        NONE
    }

    /** Why a student stays out of the ranking. */
    public enum Exclusion {
        /** The funding is not eligible (a contract student). */
        FUNDING,
        /** A «на» in some discipline. */
        NOT_CERTIFIED,
        /** A grade of 2 or less on the five-point scale, or «нз». */
        UNSATISFACTORY,
        /** A discipline without a result. */
        MISSING,
        /** Nothing counted in the average. */
        NO_GRADES
    }

    /** How one discipline went into the average. */
    public enum Note {
        /** A five-point grade, counted as is. */
        GRADE,
        /** A grade of another scale, converted to five points by the journal's table, then counted. */
        CONVERTED,
        /** «на» counted as 0 with its coefficient. */
        NOT_CERTIFIED_ZERO,
        /** «на» left out with its coefficient. */
        NOT_CERTIFIED_EXCLUDED,
        /** «зар» counted as 5. */
        CREDITED_MAX,
        /** «нз» counted as 0. */
        NOT_CREDITED_ZERO,
        /** «зар» or «нз» left out with the coefficient. */
        CREDIT_EXCLUDED,
        /** No result: left out. */
        MISSING
    }

    /**
     * Scholarship places.
     *
     * @param base               students the shares are counted from ({@link RatingScheme.LimitBase})
     * @param scholarship        places with a scholarship (special ones included when they are inside)
     * @param special            places for special achievements
     * @param tieAtScholarshipLine the last place with a scholarship and the first without share a score
     * @param tieAtSpecialLine   the same at the special line
     */
    public record Limits(int base, int scholarship, int special, boolean tieAtScholarshipLine,
                         boolean tieAtSpecialLine) {
    }

    /**
     * One student of the ranking.
     *
     * @param place     1-based place among the admitted (equal scores share it); {@code null} when not admitted
     * @param tied      the score equals a neighbour's on every tie-break rule
     */
    public record Row(Score score, Integer place, boolean tied, Allotment allotment) {
    }

    /**
     * The score of one student with its explanation. Every number is unrounded; lists round to
     * {@link RatingScheme#decimals()}.
     *
     * @param average      five-point average; {@code null} when nothing counted
     * @param extraApplied extra points within the cap
     * @param exclusions   why the student is not admitted (empty: admitted)
     */
    public record Score(UUID studentId, Funding funding, BigDecimal weightedSum, BigDecimal coefficientSum,
                        BigDecimal average, BigDecimal academic, BigDecimal extraRaw, BigDecimal extraApplied,
                        BigDecimal total, List<Term> terms, List<Exclusion> exclusions) {

        public Score {
            terms = List.copyOf(terms);
            exclusions = List.copyOf(exclusions);
        }

        public boolean admitted() {
            return exclusions.isEmpty();
        }
    }

    /**
     * One discipline of the explanation.
     *
     * @param grade     the grade in its own scale; {@code null} without one
     * @param fivePoint what counted on the five-point scale; {@code null} when left out
     * @param weighted  {@code fivePoint × coefficient}; {@code null} when left out
     */
    public record Term(UUID disciplineId, RatingCandidate.Kind kind, Integer grade, GradeScale scale,
                       BigDecimal fivePoint, BigDecimal coefficient, BigDecimal weighted, Note note) {

        public boolean counted() {
            return fivePoint != null;
        }
    }
}
