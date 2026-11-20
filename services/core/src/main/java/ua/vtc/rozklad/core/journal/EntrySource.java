package ua.vtc.rozklad.core.journal;

/** Where a cell write came from (audited): the grid, a range paste, the phone mode, the offline queue. */
public enum EntrySource {
    GRID,
    PASTE,
    PHONE,
    OFFLINE_SYNC
}
