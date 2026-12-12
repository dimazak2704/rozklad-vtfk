package ua.vtc.rozklad.core.journal.internal.controlperiod;

import java.time.LocalDate;
import java.util.EnumSet;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import ua.vtc.rozklad.core.journal.ColumnKind;

/**
 * How one control period (КП) column is computed.
 *
 * @param includeKinds kinds of columns PERIOD_AUTO takes (never CONTROL_PERIOD)
 * @param decimals     0 or 1
 * @param minGrades    fewer counted values give «н/а — замало оцінок»
 * @param startsOn     the first day of the period
 * @param endsOn       the last day of the period
 * @param marked       columns the teacher ticked ({@code true}) or unticked ({@code false})
 */
public record ControlPeriodSettings(SourceMode mode, Set<ColumnKind> includeKinds, Rounding rounding, int decimals,
                                    int minGrades, LocalDate startsOn, LocalDate endsOn, Map<UUID, Boolean> marked) {

    /**
     * Every kind a column the КП may average has (not CONTROL_PERIOD, nor the semester final and the exam, which are
     * computed from the КП): what a new КП takes.
     */
    public static final Set<ColumnKind> ALL_KINDS = Set.copyOf(EnumSet.complementOf(
            EnumSet.of(ColumnKind.CONTROL_PERIOD, ColumnKind.SEMESTER_FINAL, ColumnKind.EXAM)));
    public static final int MIN_GRADES_MAX = 50;

    public ControlPeriodSettings {
        Objects.requireNonNull(mode, "mode");
        Objects.requireNonNull(rounding, "rounding");
        Objects.requireNonNull(startsOn, "startsOn");
        Objects.requireNonNull(endsOn, "endsOn");
        includeKinds = includeKinds == null || includeKinds.isEmpty() ? Set.of()
                : Set.copyOf(EnumSet.copyOf(includeKinds));
        if (includeKinds.contains(ColumnKind.CONTROL_PERIOD)) {
            throw new IllegalArgumentException("a control period does not average control periods");
        }
        if (decimals < 0 || decimals > 1) {
            throw new IllegalArgumentException("decimals must be 0 or 1");
        }
        if (minGrades < 1 || minGrades > MIN_GRADES_MAX) {
            throw new IllegalArgumentException("minGrades must be within 1.." + MIN_GRADES_MAX);
        }
        marked = marked == null ? Map.of() : Map.copyOf(marked);
    }

    /** The defaults of a new КП over the period: every kind, half up to an integer, at least one grade. */
    public static ControlPeriodSettings defaults(LocalDate startsOn, LocalDate endsOn) {
        return new ControlPeriodSettings(SourceMode.PERIOD_AUTO, ALL_KINDS, Rounding.HALF_UP, 0, 1, startsOn, endsOn,
                Map.of());
    }
}
