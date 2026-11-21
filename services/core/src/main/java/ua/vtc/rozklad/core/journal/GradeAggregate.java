package ua.vtc.rozklad.core.journal;

import java.math.BigDecimal;
import java.util.Objects;
import java.util.UUID;

/**
 * The grades of one student in one gradebook, summarised by {@link GradeAverages} (ids only, no names).
 *
 * @param average           the mean of the values that count ({@link GradeAverages#averageValue}), two decimals
 *                          HALF_UP; {@code null} when nothing counts
 * @param gradedCount       how many cells counted in the average
 * @param lastControlPeriod the value of the latest control period (КП) cell; {@code null} without one
 * @param twos              unsatisfactory grades (at most {@link GradeScale#unsatisfactoryMax()} of the scale)
 * @param notCertified      cells with the builtin «на» mark ({@link GradeAverages#NOT_CERTIFIED_MARK})
 * @param scale             the gradebook's scale: the average, the КП and the twos are in it (D-F1); the rating
 *                          converts it with {@link JournalGradeScales#ratingConversion()}
 */
public record GradeAggregate(UUID studentId, UUID gradebookId, UUID disciplineId, BigDecimal average,
                             int gradedCount, BigDecimal lastControlPeriod, int twos, int notCertified,
                             GradeScale scale) {

    public GradeAggregate {
        Objects.requireNonNull(scale, "scale");
        Objects.requireNonNull(studentId, "studentId");
        Objects.requireNonNull(gradebookId, "gradebookId");
        Objects.requireNonNull(disciplineId, "disciplineId");
    }
}
