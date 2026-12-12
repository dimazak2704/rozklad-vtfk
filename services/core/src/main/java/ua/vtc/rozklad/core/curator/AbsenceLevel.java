package ua.vtc.rozklad.core.curator;

/** Where a student's unexcused hours stand against the thresholds of {@link CuratorRules}. */
public enum AbsenceLevel {
    NONE,
    /** At or above the first threshold (20 hours by default). */
    WARN,
    /** At or above the second threshold (40 hours by default). */
    CRITICAL;

    public boolean atLeast(AbsenceLevel other) {
        return compareTo(other) >= 0;
    }
}
