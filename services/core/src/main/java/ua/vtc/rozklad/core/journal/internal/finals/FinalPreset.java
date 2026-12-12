package ua.vtc.rozklad.core.journal.internal.finals;

/**
 * How the semester part of a final is computed (J-03, DEC-24). With an exam the final is
 * {@code (1 − examWeight) × semester part + examWeight × exam}.
 */
public enum FinalPreset {
    /** The mean of the gradebook's control periods (КП), each with the same weight; the default. */
    KP_AVERAGE,
    /** The control periods with the weights the formula gives by their number («КП1 0,4, КП2 0,6»). */
    KP_WEIGHTED,
    /** The row average of every grade that counts in averages (no КП). */
    GRADES_AVERAGE
}
