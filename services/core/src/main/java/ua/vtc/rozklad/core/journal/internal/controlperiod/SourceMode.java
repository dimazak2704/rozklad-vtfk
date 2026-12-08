package ua.vtc.rozklad.core.journal.internal.controlperiod;

/**
 * Which columns a control period (КП) averages. {@code PERIOD_AUTO}: every counted column of the included kinds
 * dated inside the period, minus the ones the teacher unticked, plus the ones the teacher ticked outside it.
 * {@code EXPLICIT}: exactly the ticked columns.
 */
public enum SourceMode {
    PERIOD_AUTO,
    EXPLICIT
}
