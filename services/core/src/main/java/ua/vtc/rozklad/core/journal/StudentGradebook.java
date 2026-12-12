package ua.vtc.rozklad.core.journal;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.Objects;

/**
 * A gradebook of the student's semester with the student's own summary ({@link GradeAverages} over the cells the
 * student sees, see {@link StudentJournalQueries}).
 *
 * @param memberFrom        the first day the student was in the gradebook's group, not before the semester start
 * @param memberTo          the last day the student was in the group, not after the semester end
 * @param average           two decimals HALF_UP, in the gradebook's scale; {@code null} when nothing counts
 * @param gradedCount       how many cells counted in the average
 * @param lastControlPeriod the value of the latest control period (КП) cell; {@code null} without one
 * @param twos              unsatisfactory grades of the scale
 * @param notCertified      cells with the builtin «на» mark
 */
public record StudentGradebook(GradebookRef gradebook, LocalDate memberFrom, LocalDate memberTo, BigDecimal average,
                               int gradedCount, BigDecimal lastControlPeriod, int twos, int notCertified) {

    public StudentGradebook {
        Objects.requireNonNull(gradebook, "gradebook");
        Objects.requireNonNull(memberFrom, "memberFrom");
        Objects.requireNonNull(memberTo, "memberTo");
    }
}
