package ua.vtc.rozklad.core.contingent.internal.roster;

import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.EnumMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.TreeMap;
import ua.vtc.rozklad.core.contingent.RosterLayoutAdvisor.NameOrder;

/**
 * Where the students are in a group list: the sheet (0-based index), the header row and the data rows (1-based, as
 * the user sees them; {@code lastDataRow == null} = to the end of the sheet), the role of every column (0-based;
 * missing columns are {@link ColumnRole#IGNORE}) and the order of the parts of a full-name cell.
 */
public record RosterLayout(int sheet, Integer headerRow, int firstDataRow, Integer lastDataRow,
                           Map<Integer, ColumnRole> columns, NameOrder nameOrder) {

    public RosterLayout {
        Map<Integer, ColumnRole> sorted = new TreeMap<>();
        columns.forEach((index, role) -> {
            if (role != ColumnRole.IGNORE) {
                sorted.put(index, role);
            }
        });
        columns = Collections.unmodifiableMap(sorted);
        Objects.requireNonNull(nameOrder, "nameOrder");
    }

    public Optional<Integer> column(ColumnRole role) {
        return columns.entrySet().stream().filter(entry -> entry.getValue() == role).map(Map.Entry::getKey)
                .findFirst();
    }

    public boolean hasName() {
        return columns.containsValue(ColumnRole.FULL_NAME)
                || columns.containsValue(ColumnRole.LAST_NAME) && columns.containsValue(ColumnRole.FIRST_NAME);
    }

    /**
     * Required roles nobody marked: {@code FULL_NAME} without any name column, otherwise the missing half of surname
     * and first name. Empty when {@link #hasName()}.
     */
    public List<ColumnRole> missingRoles() {
        if (hasName()) {
            return List.of();
        }
        boolean last = columns.containsValue(ColumnRole.LAST_NAME);
        boolean first = columns.containsValue(ColumnRole.FIRST_NAME);
        if (last) {
            return List.of(ColumnRole.FIRST_NAME);
        }
        return first ? List.of(ColumnRole.LAST_NAME) : List.of(ColumnRole.FULL_NAME);
    }

    /**
     * Contradictions of the layout on this workbook (field → Ukrainian message); empty when it fits: the sheet
     * exists, rows are inside it and in order, columns are inside the sheet, unique roles appear once, the name is
     * not both one full-name column and separate parts. A missing name is not a contradiction ({@link #missingRoles}).
     */
    public Map<String, String> problems(RosterWorkbook workbook) {
        Map<String, String> problems = new LinkedHashMap<>();
        if (sheet < 0 || sheet >= workbook.sheets().size()) {
            problems.put("sheet", "У файлі немає такого аркуша.");
            return problems;
        }
        RosterWorkbook.Sheet data = workbook.sheets().get(sheet);
        int rows = data.rows().size();
        if (headerRow != null && (headerRow < 1 || headerRow > rows)) {
            problems.put("headerRow", "Рядок заголовка має бути від 1 до %d.".formatted(rows));
        }
        if (firstDataRow < 1 || firstDataRow > rows) {
            problems.put("firstDataRow", "Перший рядок зі студентом має бути від 1 до %d.".formatted(rows));
        } else if (headerRow != null && firstDataRow <= headerRow) {
            problems.put("firstDataRow", "Перший рядок зі студентом має йти після заголовка.");
        }
        if (lastDataRow != null && (lastDataRow < firstDataRow || lastDataRow > rows)) {
            problems.put("lastDataRow", "Останній рядок зі студентом має бути від %d до %d."
                    .formatted(Math.max(1, firstDataRow), rows));
        }
        int width = Math.max(1, data.width());
        Map<ColumnRole, Integer> seen = new EnumMap<>(ColumnRole.class);
        for (Map.Entry<Integer, ColumnRole> column : columns.entrySet()) {
            if (column.getKey() < 0 || column.getKey() >= width) {
                problems.put("columns", "Стовпця %d у файлі немає: їх лише %d.".formatted(column.getKey() + 1, width));
                continue;
            }
            Integer previous = seen.put(column.getValue(), column.getKey());
            if (previous != null && column.getValue().unique()) {
                problems.put("columns", "Роль «%s» призначено двом стовпцям (%d і %d)."
                        .formatted(RosterLabels.role(column.getValue()), previous + 1, column.getKey() + 1));
            }
        }
        boolean full = seen.containsKey(ColumnRole.FULL_NAME);
        boolean split = seen.containsKey(ColumnRole.LAST_NAME) || seen.containsKey(ColumnRole.FIRST_NAME)
                || seen.containsKey(ColumnRole.MIDDLE_NAME);
        if (full && split) {
            problems.putIfAbsent("columns", "ПІБ і окремі частини імені разом позначати не можна.");
        }
        return problems;
    }

    /** A stable fingerprint of the layout (part of the import version). */
    String fingerprint() {
        StringBuilder text = new StringBuilder();
        text.append(sheet).append('|').append(headerRow).append('|').append(firstDataRow).append('|')
                .append(lastDataRow).append('|').append(nameOrder);
        columns.forEach((index, role) -> text.append('|').append(index).append('=').append(role));
        return sha256(text.toString());
    }

    static String sha256(String text) {
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256").digest(text.getBytes(StandardCharsets.UTF_8));
            return java.util.HexFormat.of().formatHex(digest, 0, 12);
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException("SHA-256 is part of every JDK", e);
        }
    }
}
