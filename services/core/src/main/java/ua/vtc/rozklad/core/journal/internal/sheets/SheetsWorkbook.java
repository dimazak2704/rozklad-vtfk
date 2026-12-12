package ua.vtc.rozklad.core.journal.internal.sheets;

import java.util.List;
import java.util.Objects;

/**
 * An uploaded Sheets journal as text cells: every visible sheet in file order, each row trimmed of empty trailing
 * cells. It holds students' names and grades, so it lives only in memory between the preview and the apply.
 */
public record SheetsWorkbook(List<Sheet> sheets) {

    public SheetsWorkbook {
        sheets = List.copyOf(sheets);
    }

    /** One sheet: its name and its rows (0-based), a missing cell reads as an empty string. */
    public record Sheet(String name, List<List<String>> rows) {

        public Sheet {
            Objects.requireNonNull(name, "name");
            rows = rows.stream().map(List::copyOf).toList();
        }

        public String cell(int row, int column) {
            if (row < 0 || row >= rows.size()) {
                return "";
            }
            List<String> cells = rows.get(row);
            return column < 0 || column >= cells.size() ? "" : cells.get(column);
        }

        public int width() {
            return rows.stream().mapToInt(List::size).max().orElse(0);
        }
    }
}
