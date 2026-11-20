package ua.vtc.rozklad.officedocs;

/**
 * Look of a whole table row. {@link #SECTION} is a heading row inside the table: one cell spanning all
 * columns (for example «Не допущені до рейтингу»).
 */
public enum RowStyle {
    NORMAL(false, false, null),
    BOLD(true, false, null),
    /** Secondary rows (expelled students, archived lines): grey italic text. */
    MUTED(false, true, null),
    HIGHLIGHT(false, false, Fill.YELLOW),
    WARNING(false, false, Fill.RED),
    SUCCESS(false, false, Fill.GREEN),
    TOTAL(true, false, Fill.LIGHT_GREY),
    SECTION(true, false, Fill.GREY);

    private final boolean bold;
    private final boolean italic;
    private final Fill fill;

    RowStyle(boolean bold, boolean italic, Fill fill) {
        this.bold = bold;
        this.italic = italic;
        this.fill = fill;
    }

    public boolean bold() {
        return bold;
    }

    public boolean italic() {
        return italic;
    }

    /** Row background, {@code null} for none. */
    public Fill fill() {
        return fill;
    }

    /** Grey text colour of {@link #MUTED} rows. */
    public boolean muted() {
        return this == MUTED;
    }
}
