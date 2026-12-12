package ua.vtc.rozklad.core.journal;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.Objects;

/**
 * A gradebook of the student's semester with the student's own summary ({@link GradeAverages} over the cells the
 * student sees, see {@link StudentJournalQueries}).
 *
 * @param memberFrom        the first day the student was in the gradebook's group, not before the semester start
 * @param memberTo          the last day the student was in the group, not after the semester end
 * @param average           two decimals HALF_UP, in the gradebook's scale; {@code null} when nothing counts
 * @param gradedCount       how many cells counted in the average
 * @param lastControlPeriod the value of the latest control period (КП) the student sees, as the grid computes it
 *                          (a hand-set value wins); {@code null} without one or without a value
 * @param twos              unsatisfactory grades of the scale
 * @param notCertified      cells with the builtin «на» mark
 * @param controlPeriods    every КП of the gradebook the student sees, by date and number
 */
public record StudentGradebook(GradebookRef gradebook, LocalDate memberFrom, LocalDate memberTo, BigDecimal average,
                               int gradedCount, BigDecimal lastControlPeriod, int twos, int notCertified,
                               List<StudentControlPeriod> controlPeriods) {

    public StudentGradebook {
        Objects.requireNonNull(gradebook, "gradebook");
        Objects.requireNonNull(memberFrom, "memberFrom");
        Objects.requireNonNull(memberTo, "memberTo");
        controlPeriods = List.copyOf(controlPeriods);
    }
}
