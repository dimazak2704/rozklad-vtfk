package ua.vtc.rozklad.core.journal;

/** What changed journal cells ({@link JournalEntriesChanged#source()}). */
public enum JournalChangeSource {
    /** A cell batch from the grid. */
    GRID,
    /** A range paste. */
    PASTE,
    /** The phone mode. */
    PHONE,
    /** The offline queue of the phone mode. */
    OFFLINE_SYNC,
    /** An import (the Sheets journal migration). */
    IMPORT,
    /** Values accepted from an AI suggestion. */
    AI_ASSISTED,
    /** A cell set back from its history. */
    RESTORE,
    /** An own column created, changed or deleted (with its cells). */
    COLUMN,
    /** A student label set, changed or removed. */
    STUDENT_LABEL,
    /** The topic of a pair (the lesson log) set or cleared. */
    LESSON_LOG,
    /** A retake of an academic debt: the student's final changed without a cell (lane 3-1a). */
    RETAKE;

    /** The source of a cell batch. */
    public static JournalChangeSource of(EntrySource source) {
        return switch (source) {
            case GRID -> GRID;
            case PASTE -> PASTE;
            case PHONE -> PHONE;
            case OFFLINE_SYNC -> OFFLINE_SYNC;
            case IMPORT -> IMPORT;
            case AI_ASSISTED -> AI_ASSISTED;
        };
    }
}
