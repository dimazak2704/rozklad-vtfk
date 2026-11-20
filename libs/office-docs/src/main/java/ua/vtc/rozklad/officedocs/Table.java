package ua.vtc.rozklad.officedocs;

import java.util.ArrayList;
import java.util.List;
import java.util.Objects;
import java.util.TreeSet;

/**
 * A bordered table: columns with widths, optional grouped headers (a second header row above the column
 * headers), rows with styles, bold separator rules and frozen leading columns (XLSX).
 *
 * <p>{@code separatorsAfter} holds one-based data row numbers: {@code 4} draws a bold rule between data rows 4
 * and 5 (for example after the last student inside the scholarship limit). Section rows count as rows.
 *
 * <p>Build one with {@link #builder()}.
 */
public record Table(List<Column> columns, List<HeaderGroup> headerGroups, List<Row> rows,
                    List<Integer> separatorsAfter, int frozenColumns, int fontSize) implements Block {

    /** Default table font size of the college documents, in points. */
    public static final int DEFAULT_FONT_SIZE = 12;

    public Table {
        Objects.requireNonNull(columns, "columns");
        Objects.requireNonNull(headerGroups, "headerGroups");
        Objects.requireNonNull(rows, "rows");
        Objects.requireNonNull(separatorsAfter, "separatorsAfter");
        if (columns.isEmpty()) {
            throw new IllegalArgumentException("A table needs at least one column");
        }
        columns = List.copyOf(columns);
        headerGroups = List.copyOf(headerGroups);
        rows = List.copyOf(rows);
        checkGroups(columns.size(), headerGroups);
        checkRows(columns.size(), rows);
        separatorsAfter = List.copyOf(new TreeSet<>(separatorsAfter));
        for (int after : separatorsAfter) {
            if (after < 1 || after > rows.size()) {
                throw new IllegalArgumentException(
                        "A separator goes after a data row 1.." + rows.size() + ", got " + after);
            }
        }
        if (frozenColumns < 0 || frozenColumns > columns.size()) {
            throw new IllegalArgumentException("Frozen columns must be 0.." + columns.size() + ": " + frozenColumns);
        }
        if (fontSize < 6 || fontSize > 16) {
            throw new IllegalArgumentException("A table font size must be 6..16 pt: " + fontSize);
        }
    }

    public static Builder builder() {
        return new Builder();
    }

    /** One header row, or two when there are header groups. */
    public int headerRowCount() {
        return headerGroups.isEmpty() ? 1 : 2;
    }

    /** The group over the column, or {@code null}. */
    public HeaderGroup groupOf(int column) {
        return headerGroups.stream().filter(group -> group.covers(column)).findFirst().orElse(null);
    }

    /** Whether a bold rule is drawn under the zero-based data row. */
    public boolean separatorAfterIndex(int rowIndex) {
        return separatorsAfter.contains(rowIndex + 1);
    }

    /** Sum of the column widths, in millimetres. */
    public double widthMm() {
        return columns.stream().mapToDouble(Column::widthMm).sum();
    }

    private static void checkGroups(int columnCount, List<HeaderGroup> groups) {
        boolean[] taken = new boolean[columnCount];
        for (HeaderGroup group : groups) {
            if (group.lastColumn() >= columnCount) {
                throw new IllegalArgumentException("The header group «" + group.label() + "» goes past the last column");
            }
            for (int column = group.firstColumn(); column <= group.lastColumn(); column++) {
                if (taken[column]) {
                    throw new IllegalArgumentException("Header groups overlap at column " + column);
                }
                taken[column] = true;
            }
        }
    }

    private static void checkRows(int columnCount, List<Row> rows) {
        for (int i = 0; i < rows.size(); i++) {
            Row row = rows.get(i);
            Objects.requireNonNull(row, "row");
            if (!row.isSection() && row.cells().size() != columnCount) {
                throw new IllegalArgumentException("Row " + (i + 1) + " has " + row.cells().size()
                        + " cells, the table has " + columnCount + " columns");
            }
        }
    }

    /** Collects columns, groups and rows; {@link #build()} validates them. */
    public static final class Builder {

        private final List<Column> columns = new ArrayList<>();
        private final List<HeaderGroup> groups = new ArrayList<>();
        private final List<Row> rows = new ArrayList<>();
        private final List<Integer> separators = new ArrayList<>();
        private int frozenColumns;
        private int fontSize = DEFAULT_FONT_SIZE;

        private Builder() {
        }

        public Builder column(Column column) {
            columns.add(Objects.requireNonNull(column, "column"));
            return this;
        }

        public Builder columns(List<Column> more) {
            more.forEach(this::column);
            return this;
        }

        /** A grouped header over {@code span} columns starting at the zero-based {@code firstColumn}. */
        public Builder group(String label, int firstColumn, int span) {
            groups.add(new HeaderGroup(label, firstColumn, span));
            return this;
        }

        public Builder row(Row row) {
            rows.add(Objects.requireNonNull(row, "row"));
            return this;
        }

        public Builder row(Object... values) {
            return row(Row.of(values));
        }

        public Builder rows(List<Row> more) {
            more.forEach(this::row);
            return this;
        }

        /** A bold rule after the current last row. */
        public Builder separator() {
            if (rows.isEmpty()) {
                throw new IllegalStateException("A separator follows a row; add a row first");
            }
            separators.add(rows.size());
            return this;
        }

        /** A bold rule after the one-based data row. */
        public Builder separatorAfter(int rowNumber) {
            separators.add(rowNumber);
            return this;
        }

        public Builder frozenColumns(int count) {
            this.frozenColumns = count;
            return this;
        }

        public Builder fontSize(int points) {
            this.fontSize = points;
            return this;
        }

        public Table build() {
            return new Table(columns, groups, rows, separators, frozenColumns, fontSize);
        }
    }
}
