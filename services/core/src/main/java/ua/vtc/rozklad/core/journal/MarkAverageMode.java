package ua.vtc.rozklad.core.journal;

/** How a mark counts in an average: not at all, as 0, or as the mark's own numeric value. */
public enum MarkAverageMode {
    IGNORE,
    ZERO,
    VALUE
}
