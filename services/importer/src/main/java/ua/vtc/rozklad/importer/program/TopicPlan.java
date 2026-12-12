package ua.vtc.rozklad.importer.program;

import java.util.ArrayList;
import java.util.EnumMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Pattern;
import ua.vtc.rozklad.importer.program.ProgramDraft.Hours;
import ua.vtc.rozklad.importer.report.Issues;
import ua.vtc.rozklad.importer.report.RowType;
import ua.vtc.rozklad.importer.text.TextNormalizer;

/**
 * The thematic plan of a program (a table of topics with Лекц. | Практ. | Лаб. | Сем. columns). {@link #check}: the
 * per-topic hours should add up to the structure table; real programs disagree (labs 18 by topics vs 20 in the
 * structure), which becomes a warning. {@link #topics}: the plan's topic rows for the gradebook topic plans (J-02).
 */
final class TopicPlan {

    private static final Pattern NUMBER = Pattern.compile("^\\d{1,3}$");
    private static final int MIN_TOPIC_ROWS = 3;

    private static final Pattern SECTION = Pattern.compile(
            "^(?:[ivxlcі\\d]{1,5}[.)]?\\s+)?(розділ|модуль|змістовий модуль|змістовний модуль|частина)\\b.*",
            Pattern.UNICODE_CASE | Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CHARACTER_CLASS);
    /** A cell of only a number or numbering («3», «1.», «6-7», «1.2»): not a title. */
    private static final Pattern NUMBERING = Pattern.compile("^[\\d.,()\\s–—-]*$");
    private static final int SECTION_MAX = 200;
    private static final int TITLE_MAX = 500;
    private static final int HOURS_MAX = 200;

    private enum Kind {
        LECTURES("лекц", "лекції", "LECTURE"), PRACTICE("практ", "практичні", "PRACTICE"),
        LABS("лаб", "лабораторні", "LAB"), SEMINARS("сем", "семінарські", "SEMINAR");

        private final String fragment;
        private final String label;
        private final String topicKind;

        Kind(String fragment, String label, String topicKind) {
            this.fragment = fragment;
            this.label = label;
            this.topicKind = topicKind;
        }
    }

    private TopicPlan() {
    }

    static void check(ProgramDocument document, Hours hours, Issues issues) {
        for (ProgramDocument.Table table : document.tables()) {
            Map<Kind, Integer> columns = headerColumns(table.rows());
            if (columns == null || topicRows(table.rows()) < MIN_TOPIC_ROWS) {
                continue;
            }
            Map<Kind, Integer> sums = new EnumMap<>(Kind.class);
            for (List<String> row : table.rows()) {
                String text = TextNormalizer.key(String.join(" ", row));
                if (text.contains("разом") || text.contains("всього") || text.contains("усього")) {
                    continue;
                }
                columns.forEach((kind, column) -> {
                    if (column < row.size() && NUMBER.matcher(row.get(column).strip()).matches()) {
                        sums.merge(kind, Integer.parseInt(row.get(column).strip()), Integer::sum);
                    }
                });
            }
            compare(Kind.LECTURES, sums, hours.lectures(), table, issues);
            compare(Kind.PRACTICE, sums, hours.practice(), table, issues);
            compare(Kind.LABS, sums, hours.labs(), table, issues);
            compare(Kind.SEMINARS, sums, hours.seminars(), table, issues);
            return;
        }
    }

    /**
     * Topic rows of the first thematic plan table: one topic per kind with hours, in the section of the latest
     * «Розділ …» / «Модуль …» row; «Разом» rows are skipped. Empty when the program has no such table (the caller
     * may then ask the AI, {@code ProgramTopicsSpec}).
     */
    static List<ProgramDraft.Topic> topics(ProgramDocument document) {
        for (ProgramDocument.Table table : document.tables()) {
            List<List<String>> rows = table.rows();
            int headerRow = headerRow(rows);
            if (headerRow < 0 || topicRows(rows) < MIN_TOPIC_ROWS) {
                continue;
            }
            Map<Kind, Integer> columns = headerColumns(rows);
            int titleColumn = titleColumn(rows, headerRow, columns);
            List<ProgramDraft.Topic> topics = new ArrayList<>();
            String section = null;
            for (int r = headerRow + 1; r < rows.size(); r++) {
                List<String> row = rows.get(r);
                String title = titleColumn < row.size() ? TextNormalizer.clean(row.get(titleColumn)) : "";
                String key = TextNormalizer.key(String.join(" ", row));
                if (title.isEmpty() || NUMBERING.matcher(title).matches() || key.startsWith("разом") || key.startsWith("всього") || key.startsWith("усього")
                        || TextNormalizer.key(title).startsWith("разом")) {
                    continue;
                }
                Map<Kind, Integer> hours = new EnumMap<>(Kind.class);
                columns.forEach((kind, column) -> {
                    if (column < row.size() && column != titleColumn
                            && NUMBER.matcher(row.get(column).strip()).matches()) {
                        int value = Integer.parseInt(row.get(column).strip());
                        if (value > 0) {
                            hours.put(kind, Math.min(value, HOURS_MAX));
                        }
                    }
                });
                if (hours.isEmpty()) {
                    if (SECTION.matcher(title).matches()) {
                        section = clip(title, SECTION_MAX);
                    }
                    continue;
                }
                String topicTitle = clip(title, TITLE_MAX);
                String topicSection = section;
                hours.forEach((kind, value) -> topics.add(new ProgramDraft.Topic(topicSection, topicTitle,
                        kind.topicKind, value)));
            }
            if (!topics.isEmpty()) {
                return List.copyOf(topics);
            }
        }
        return List.of();
    }

    /** The first of the first four rows that names lectures and one more kind; -1 when none. */
    private static int headerRow(List<List<String>> rows) {
        for (int r = 0; r < Math.min(4, rows.size()); r++) {
            if (headerColumns(List.of(rows.get(r))) != null) {
                return r;
            }
        }
        return -1;
    }

    /**
     * The title column: of the columns named «Назва…», «Тема…», «Зміст…», «Найменування…» (or of all non-hours columns
     * when none is named) the one with the most text below the header. DOCX header cells span several columns while
     * data rows repeat the number there, so the name alone does not pick the column.
     */
    private static int titleColumn(List<List<String>> rows, int headerRow, Map<Kind, Integer> kinds) {
        int width = rows.stream().mapToInt(List::size).max().orElse(0);
        List<Integer> named = new ArrayList<>();
        for (int r = 0; r <= headerRow; r++) {
            List<String> row = rows.get(r);
            for (int c = 0; c < row.size(); c++) {
                String label = TextNormalizer.key(row.get(c));
                if (!kinds.containsValue(c) && !named.contains(c) && (label.startsWith("назв")
                        || label.startsWith("тема") || label.startsWith("зміст") || label.startsWith("найменування"))) {
                    named.add(c);
                }
            }
        }
        List<Integer> candidates = new ArrayList<>(named);
        if (candidates.isEmpty()) {
            for (int c = 0; c < width; c++) {
                if (!kinds.containsValue(c)) {
                    candidates.add(c);
                }
            }
        }
        int best = candidates.isEmpty() ? 0 : candidates.getFirst();
        long bestLength = -1;
        for (int column : candidates) {
            long length = rows.stream().skip(headerRow + 1L).filter(row -> column < row.size())
                    .map(row -> row.get(column)).filter(cell -> !NUMBERING.matcher(cell).matches())
                    .mapToLong(String::length).sum();
            if (length > bestLength) {
                best = column;
                bestLength = length;
            }
        }
        return best;
    }

    private static String clip(String text, int max) {
        return text.length() <= max ? text : text.substring(0, max).strip();
    }

    private static Map<Kind, Integer> headerColumns(List<List<String>> rows) {
        for (int r = 0; r < Math.min(4, rows.size()); r++) {
            List<String> row = rows.get(r);
            Map<Kind, Integer> columns = new EnumMap<>(Kind.class);
            for (int c = 0; c < row.size(); c++) {
                String label = TextNormalizer.key(row.get(c));
                for (Kind kind : Kind.values()) {
                    if (label.startsWith(kind.fragment) && !columns.containsKey(kind)) {
                        columns.put(kind, c);
                    }
                }
            }
            if (columns.containsKey(Kind.LECTURES) && columns.size() >= 2) {
                return columns;
            }
        }
        return null;
    }

    private static int topicRows(List<List<String>> rows) {
        int count = 0;
        for (List<String> row : rows) {
            String text = TextNormalizer.key(String.join(" ", row));
            if (text.contains("тема") || text.contains("лабораторна робота") || text.contains("практичне заняття")) {
                count++;
            }
        }
        return count;
    }

    private static void compare(Kind kind, Map<Kind, Integer> sums, Integer structure, ProgramDocument.Table table,
                                Issues issues) {
        int byTopics = sums.getOrDefault(kind, 0);
        int declared = structure == null ? 0 : structure;
        if (byTopics == 0 && declared == 0 || byTopics == declared) {
            return;
        }
        issues.warn(RowType.HOURS, kind.label + ": " + byTopics + " / " + declared, "таблиця " + (table.index() + 1),
                "За тематичним планом " + kind.label + " — " + byTopics + " год, а в таблиці структури — " + declared
                        + " год.");
    }
}
