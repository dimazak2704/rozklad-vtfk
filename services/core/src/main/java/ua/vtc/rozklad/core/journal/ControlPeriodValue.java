package ua.vtc.rozklad.core.journal;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.Objects;
import java.util.UUID;

/**
 * One student's value of one control period (КП) column, ids only, for later readers (finals, the student cabinet,
 * the rating, digests).
 *
 * @param number   the КП's order in the group's semester (КП1, КП2, …)
 * @param endsOn   the last day of the period (the column's date)
 * @param value    the value in the gradebook's scale ({@code null}: {@code TOO_FEW_GRADES})
 * @param detached the calendar period is gone or no longer applies: the column is kept read-only with its last
 *                 bounds
 */
public record ControlPeriodValue(UUID gradebookId, UUID columnId, int number, LocalDate endsOn, UUID studentId,
                                 BigDecimal value, ControlPeriodStatus status, boolean detached) {

    public ControlPeriodValue {
        Objects.requireNonNull(gradebookId, "gradebookId");
        Objects.requireNonNull(columnId, "columnId");
        Objects.requireNonNull(studentId, "studentId");
        Objects.requireNonNull(status, "status");
    }

    /** The teacher set the value by hand. */
    public boolean overridden() {
        return status == ControlPeriodStatus.OVERRIDDEN;
    }
}
