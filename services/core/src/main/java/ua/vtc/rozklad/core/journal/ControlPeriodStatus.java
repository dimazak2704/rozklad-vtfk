package ua.vtc.rozklad.core.journal;

/**
 * How a control period (КП) value of one student came out (lane 1-1a, J-01).
 * <ul>
 *   <li>{@code COMPUTED}: the average of the student's counted grades in the period, rounded as configured;</li>
 *   <li>{@code TOO_FEW_GRADES}: fewer counted grades than the configured minimum: «н/а — замало оцінок»;</li>
 *   <li>{@code NO_GRADES}: nothing to count (an empty cell);</li>
 *   <li>{@code OVERRIDDEN}: the teacher set the value by hand with a reason.</li>
 * </ul>
 */
public enum ControlPeriodStatus {
    COMPUTED,
    TOO_FEW_GRADES,
    NO_GRADES,
    OVERRIDDEN
}
