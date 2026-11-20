package ua.vtc.rozklad.core.journal;

/**
 * {@code ORPHANED}: the column's pair is gone but the column holds entries, so it is kept read-only until the
 * owner moves or deletes it. {@code HIDDEN}: the teacher hid it.
 */
public enum ColumnState {
    ACTIVE,
    ORPHANED,
    HIDDEN
}
