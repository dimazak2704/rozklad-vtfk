package ua.vtc.rozklad.officedocs;

/**
 * A grouped header above adjacent columns, for example «КП-1» over «Оцінка» and «Пропуски». {@code firstColumn}
 * is zero-based; the group spans {@code span} columns.
 */
public record HeaderGroup(String label, int firstColumn, int span) {

    public HeaderGroup {
        label = Texts.required(label, "A header group label");
        if (firstColumn < 0) {
            throw new IllegalArgumentException("A header group starts at column 0 or later: " + firstColumn);
        }
        if (span < 1) {
            throw new IllegalArgumentException("A header group spans at least one column: " + span);
        }
    }

    /** Zero-based index of the last column of the group. */
    public int lastColumn() {
        return firstColumn + span - 1;
    }

    public boolean covers(int column) {
        return column >= firstColumn && column <= lastColumn();
    }
}
