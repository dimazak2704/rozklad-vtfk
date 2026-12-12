package ua.vtc.rozklad.core.rating;

import java.math.BigDecimal;
import java.util.List;
import java.util.Objects;
import java.util.UUID;
import ua.vtc.rozklad.core.contingent.Funding;
import ua.vtc.rozklad.core.journal.GradeScale;

/**
 * One student going into {@link RatingCalculator}: ids only, no names.
 *
 * @param extraPoints approved extra points, before the cap; zero without any
 */
public record RatingCandidate(UUID studentId, Funding funding, List<Outcome> outcomes, BigDecimal extraPoints) {

    public RatingCandidate {
        Objects.requireNonNull(studentId, "studentId");
        Objects.requireNonNull(funding, "funding");
        outcomes = List.copyOf(outcomes);
        extraPoints = extraPoints == null ? BigDecimal.ZERO : extraPoints;
        if (extraPoints.signum() < 0) {
            throw new IllegalArgumentException("extra points must not be negative: " + extraPoints);
        }
    }

    /** The semester result of one discipline. */
    public enum Kind {
        /** A grade in the gradebook's scale. */
        GRADE,
        /** «на», not certified. */
        NOT_CERTIFIED,
        /** «зар», credited. */
        CREDITED,
        /** «нз», not credited. */
        NOT_CREDITED,
        /** No result yet. */
        MISSING
    }

    /**
     * The result of one discipline with its rating coefficient.
     *
     * @param grade a whole grade of {@code scale} for {@link Kind#GRADE}, otherwise {@code null}
     * @param scale the gradebook's scale for {@link Kind#GRADE}, otherwise {@code null}
     */
    public record Outcome(UUID disciplineId, BigDecimal coefficient, Kind kind, Integer grade, GradeScale scale) {

        public Outcome {
            Objects.requireNonNull(disciplineId, "disciplineId");
            Objects.requireNonNull(coefficient, "coefficient");
            Objects.requireNonNull(kind, "kind");
            if (coefficient.signum() <= 0) {
                throw new IllegalArgumentException("coefficient must be positive: " + coefficient);
            }
            if (kind == Kind.GRADE) {
                Objects.requireNonNull(grade, "grade");
                Objects.requireNonNull(scale, "scale");
                if (!scale.contains(grade)) {
                    throw new IllegalArgumentException("grade " + grade + " is outside " + scale);
                }
            } else if (grade != null || scale != null) {
                throw new IllegalArgumentException(kind + " carries no grade");
            }
        }

        public static Outcome grade(UUID disciplineId, BigDecimal coefficient, int grade, GradeScale scale) {
            return new Outcome(disciplineId, coefficient, Kind.GRADE, grade, scale);
        }

        public static Outcome of(UUID disciplineId, BigDecimal coefficient, Kind kind) {
            return new Outcome(disciplineId, coefficient, kind, null, null);
        }
    }
}
