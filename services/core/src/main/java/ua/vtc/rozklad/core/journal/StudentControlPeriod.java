package ua.vtc.rozklad.core.journal;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.Objects;
import java.util.UUID;

/**
 * The student's value of one control period (КП) column as the teacher's grid shows it ({@code
 * GradebookDto.derived}, {@link ControlPeriods}): computed on read from the student's own cells, a hand-set value
 * wins. Only КП columns the student sees are reported (shown, dated up to today, while the student was in the group).
 *
 * @param number   the КП's order in the semester (КП1, КП2, …)
 * @param startsOn the first day of the period
 * @param endsOn   the last day of the period (the column's date)
 * @param value    what the grid shows in the gradebook's scale; {@code null} for {@code TOO_FEW_GRADES} and
 *                 {@code NO_GRADES}
 * @param detached the calendar period is gone: the column is kept read-only with its last bounds
 */
public record StudentControlPeriod(UUID columnId, int number, LocalDate startsOn, LocalDate endsOn,
                                   BigDecimal value, ControlPeriodStatus status, boolean detached) {

    public StudentControlPeriod {
        Objects.requireNonNull(columnId, "columnId");
        Objects.requireNonNull(endsOn, "endsOn");
        Objects.requireNonNull(status, "status");
    }

    /** The teacher set the value by hand. */
    public boolean overridden() {
        return status == ControlPeriodStatus.OVERRIDDEN;
    }
}
