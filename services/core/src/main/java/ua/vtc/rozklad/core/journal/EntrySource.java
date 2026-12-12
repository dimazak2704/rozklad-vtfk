package ua.vtc.rozklad.core.journal;

/**
 * Where a cell write came from (audited): the grid, a range paste, the phone mode, the offline queue, an import (the
 * Sheets journal migration) or a value accepted from an AI suggestion.
 */
public enum EntrySource {
    GRID,
    PASTE,
    PHONE,
    OFFLINE_SYNC,
    IMPORT,
    AI_ASSISTED
}
