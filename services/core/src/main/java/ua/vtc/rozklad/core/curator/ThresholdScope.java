package ua.vtc.rozklad.core.curator;

/** Over which period unexcused hours are summed against the absence thresholds of {@link CuratorRules}. */
public enum ThresholdScope {
    /** From the start of the semester (DEC-20 default). */
    SEMESTER,
    /** Each calendar month on its own; a student's level is the level of their worst month. */
    MONTH
}
