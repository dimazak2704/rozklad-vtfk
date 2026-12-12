package ua.vtc.rozklad.core.journal.internal;

import java.nio.charset.StandardCharsets;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.stream.Collectors;
import ua.vtc.rozklad.core.journal.ColumnKind;
import ua.vtc.rozklad.core.journal.ControlPeriodStatus;
import ua.vtc.rozklad.core.journal.internal.DictionaryDtos.MarkDto;
import ua.vtc.rozklad.core.journal.internal.GradebookDtos.DerivedValueDto;
import ua.vtc.rozklad.core.journal.internal.GradebookDtos.GradebookColumnDto;
import ua.vtc.rozklad.core.journal.internal.GradebookDtos.GradebookDto;
import ua.vtc.rozklad.core.journal.internal.GradebookDtos.GradebookEntryDto;
import ua.vtc.rozklad.core.journal.internal.GradebookDtos.GradebookStudentDto;
import ua.vtc.rozklad.core.journal.internal.finals.FinalsDtos.FinalValueDto;

/**
 * A gradebook as CSV for Excel and Google Sheets (design §11.11): UTF-8 with a BOM (Excel then reads Cyrillic
 * right), «;» between values (the list separator of Ukrainian Excel), CRLF lines, Ukrainian headers. One row per
 * student in roster order; a column per visible column: «19.10 п.1», «19.10 п.3 пг.1» for pairs, the title for own
 * columns. A cell is the grade and the mark code («5 в»); a control period (КП) cell is its value as the grid shows
 * it («4», «4,3», «н/а» with too few grades).
 */
public final class GradebookCsv {

    public static final String CONTENT_TYPE = "text/csv; charset=UTF-8";
    private static final char SEPARATOR = ';';
    private static final String LINE = "\r\n";
    private static final byte[] BOM = {(byte) 0xEF, (byte) 0xBB, (byte) 0xBF};
    private static final DateTimeFormatter DAY = DateTimeFormatter.ofPattern("dd.MM");

    private GradebookCsv() {
    }

    public static byte[] render(GradebookDto gradebook) {
        Map<UUID, String> codes = gradebook.marks().stream().collect(Collectors.toMap(MarkDto::id, MarkDto::code));
        Map<String, GradebookEntryDto> cells = new HashMap<>();
        gradebook.entries().forEach(entry -> cells.put(entry.columnId() + ":" + entry.studentId(), entry));
        Map<String, DerivedValueDto> derived = new HashMap<>();
        gradebook.derived().forEach(value -> derived.put(value.columnId() + ":" + value.studentId(), value));
        Map<UUID, FinalValueDto> finals = new HashMap<>();
        gradebook.finals().forEach(value -> finals.put(value.studentId(), value));
        StringBuilder out = new StringBuilder();
        List<String> header = new ArrayList<>(List.of("№", "Студент"));
        gradebook.columns().forEach(column -> header.add(title(column)));
        line(out, header);
        for (GradebookStudentDto student : gradebook.students()) {
            List<String> row = new ArrayList<>();
            row.add(String.valueOf(student.position()));
            row.add(student.student().fullName());
            for (GradebookColumnDto column : gradebook.columns()) {
                String key = column.id() + ":" + student.student().id();
                if (column.kind() == ColumnKind.CONTROL_PERIOD) {
                    row.add(controlPeriod(derived.get(key)));
                    continue;
                }
                if (column.kind() == ColumnKind.SEMESTER_FINAL) {
                    // підсумкова (3-1a): як у відомості — оцінка, «зар»/«нз» чи «на»; порожньо, поки не повна
                    FinalValueDto value = finals.get(student.student().id());
                    row.add(value == null || value.display() == null ? "" : value.display());
                    continue;
                }
                GradebookEntryDto entry = cells.get(key);
                row.add(entry == null ? "" : value(entry, codes));
            }
            line(out, row);
        }
        byte[] text = out.toString().getBytes(StandardCharsets.UTF_8);
        byte[] csv = new byte[BOM.length + text.length];
        System.arraycopy(BOM, 0, csv, 0, BOM.length);
        System.arraycopy(text, 0, csv, BOM.length, text.length);
        return csv;
    }

    /** {@code 4КІ1 СТП.csv}-like file name, ASCII-safe parts left to the controller. */
    public static String fileName(GradebookDto gradebook) {
        return "%s %s.csv".formatted(gradebook.gradebook().group().code(),
                gradebook.gradebook().discipline().shortName()).replaceAll("[\\\\/:*?\"<>|]", "_");
    }

    static String title(GradebookColumnDto column) {
        if (column.kind() == ColumnKind.LESSON) {
            String title = column.date().format(DAY) + " п." + column.pair();
            return column.subgroupNumber() > 0 ? title + " пг." + column.subgroupNumber() : title;
        }
        String title = column.shortTitle() != null ? column.shortTitle() : column.title();
        return column.subgroupNumber() > 0 ? title + " пг." + column.subgroupNumber() : title;
    }

    static String value(GradebookEntryDto entry, Map<UUID, String> codes) {
        List<String> parts = new ArrayList<>(2);
        if (entry.grade() != null) {
            parts.add(entry.grade().toString());
        }
        if (entry.markId() != null && codes.containsKey(entry.markId())) {
            parts.add(codes.get(entry.markId()));
        }
        return String.join(" ", parts);
    }

    /** A КП value with a decimal comma («4,3»); «н/а» with too few grades; empty without one. */
    static String controlPeriod(DerivedValueDto value) {
        if (value == null) {
            return "";
        }
        if (value.status() == ControlPeriodStatus.TOO_FEW_GRADES && value.value() == null) {
            return "н/а";
        }
        return value.value() == null ? "" : value.value().toPlainString().replace('.', ',');
    }

    private static void line(StringBuilder out, List<String> values) {
        for (int i = 0; i < values.size(); i++) {
            if (i > 0) {
                out.append(SEPARATOR);
            }
            out.append(quote(values.get(i)));
        }
        out.append(LINE);
    }

    static String quote(String value) {
        boolean plain = value.chars().noneMatch(c -> c == SEPARATOR || c == '"' || c == '\n' || c == '\r');
        // значення, що починається з =, +, -, @, таблиця сприйняла б як формулу (CSV injection)
        String safe = !value.isEmpty() && "=+-@".indexOf(value.charAt(0)) >= 0 ? "'" + value : value;
        return plain && safe.equals(value) ? value : "\"" + safe.replace("\"", "\"\"") + "\"";
    }
}
