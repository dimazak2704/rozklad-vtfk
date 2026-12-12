package ua.vtc.rozklad.core.contingent.internal.roster;

import java.util.List;
import java.util.Objects;

/**
 * An uploaded group list as text cells: sheets in file order, each with its rows from row 1 (empty rows kept as
 * empty lists, so a row's index + 1 is the row number the user sees). Cells are trimmed, inner whitespace collapsed,
 * values as the spreadsheet shows them (dates as {@code dd.MM.yyyy}). Held in memory only, never stored.
 */
public record RosterWorkbook(Format format, List<Sheet> sheets) {

    /** {@code TEXT}: rows pasted from Sheets or Excel (tab-separated). */
    public enum Format {
        XLSX, XLS, CSV, TEXT;

        /** Formats with named sheets (the others have one unnamed table). */
        public boolean hasSheets() {
            return this == XLSX || this == XLS;
        }
    }

    public RosterWorkbook {
        Objects.requireNonNull(format, "format");
        sheets = List.copyOf(sheets);
    }

    /** One sheet; {@link #width()} is the widest row. */
    public record Sheet(String name, List<List<String>> rows) {

        public Sheet {
            Objects.requireNonNull(name, "name");
            rows = rows.stream().map(List::copyOf).toList();
        }

        public int width() {
            return rows.stream().mapToInt(List::size).max().orElse(0);
        }

        /** The cell or {@code ""}; {@code row} is 1-based, {@code column} 0-based. */
        public String cell(int row, int column) {
            if (row < 1 || row > rows.size()) {
                return "";
            }
            List<String> cells = rows.get(row - 1);
            return column < 0 || column >= cells.size() ? "" : cells.get(column);
        }

        public boolean blank(int row) {
            return row < 1 || row > rows.size() || rows.get(row - 1).stream().allMatch(String::isEmpty);
        }

        public boolean hasData() {
            return rows.stream().anyMatch(cells -> cells.stream().anyMatch(cell -> !cell.isEmpty()));
        }
    }
}
