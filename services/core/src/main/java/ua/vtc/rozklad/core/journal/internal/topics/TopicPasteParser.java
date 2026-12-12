package ua.vtc.rozklad.core.journal.internal.topics;

import java.util.ArrayList;
import java.util.EnumMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import ua.vtc.rozklad.core.journal.TopicKind;
import ua.vtc.rozklad.core.journal.TopicPlanItem;

/**
 * Reads topics from pasted text (J-02, {@code POST …/topic-plan/paste}): rows of a thematic plan copied from Word or a
 * spreadsheet (cells separated by tabs) or plain lines «Тема 3. Нормалізація — 4 год». Deterministic, no AI.
 *
 * <ul>
 *   <li>A header row with «Лекц.», «Практ.», «Лаб.», «Сем.» columns splits each topic row into one topic per kind
 *       with hours; without a header the row's hours are its last number, and the kind comes from the title
 *       («Лабораторна робота …» → LAB) or is OTHER.</li>
 *   <li>«Розділ …», «Модуль …», «Змістовий модуль …» lines without hours open a section; «Разом», «Всього» rows are
 *       skipped; a leading number cell («1», «2.») is the topic's number, not its hours.</li>
 *   <li>A topic without hours gets one pair and a warning; nothing is invented silently.</li>
 * </ul>
 */
public final class TopicPasteParser {

    /** More topics than this in one plan are refused. */
    public static final int MAX_TOPICS = 300;

    private static final Pattern NUMBERING = Pattern.compile("^(?:№\\s*)?\\d{1,3}(?:[.)]\\d{1,3})*[.)]?$");
    private static final Pattern HOURS_CELL = Pattern.compile("^(\\d{1,3})(?:[.,]0+)?$");
    private static final Pattern EMPTY_CELL = Pattern.compile("^[-–—]?$");
    private static final Pattern SECTION = Pattern.compile(
            "^(розділ|модуль|змістовий модуль|змістовний модуль|частина)\\b.*", Pattern.UNICODE_CASE
                    | Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CHARACTER_CLASS);
    private static final Pattern TOTAL = Pattern.compile("^(разом|всього|усього|загалом|итого)\\b.*",
            Pattern.UNICODE_CASE | Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CHARACTER_CLASS);
    /** «Назва — 4 год», «Назва (4 год.)», «Назва; 4», «Назва 4 год». */
    private static final Pattern TRAILING_HOURS = Pattern.compile(
            "^(.*?\\S)\\s*(?:[(\\[;,–—]|\\s-)\\s*(\\d{1,3})\\s*(?:год[а-яіїє]*\\.?|г\\.)?\\s*[)\\]]?\\s*$"
                    + "|^(.*?\\S)\\s+(\\d{1,3})\\s*(?:год[а-яіїє]*\\.?|г\\.)\\s*$",
            Pattern.UNICODE_CASE | Pattern.CASE_INSENSITIVE);

    private TopicPasteParser() {
    }

    /** One topic read from the text; {@code line} is 1-based; {@code hoursGuessed}: the text named no hours. */
    public record Row(int line, String section, String title, TopicKind kind, int hours, boolean hoursGuessed) {
    }

    /** A note about one line ({@code line} 1-based). */
    public record Warning(int line, String message) {
    }

    public record Result(List<Row> rows, List<Warning> warnings) {
    }

    private record Header(Map<TopicKind, Integer> kinds, Integer title, Integer total) {
    }

    public static Result parse(String text, int hoursPerPair) {
        List<Row> rows = new ArrayList<>();
        List<Warning> warnings = new ArrayList<>();
        String[] lines = text == null ? new String[0] : text.split("\\R", -1);
        Header header = null;
        String section = null;
        for (int index = 0; index < lines.length; index++) {
            int line = index + 1;
            String raw = lines[index].replace(' ', ' ');
            if (raw.isBlank()) {
                continue;
            }
            List<String> cells = cells(raw);
            Header found = header(cells);
            if (found != null) {
                header = found;
                continue;
            }
            String first = firstText(cells);
            if (first == null) {
                warnings.add(new Warning(line, "Рядок без назви теми пропущено."));
                continue;
            }
            if (TOTAL.matcher(first).matches()) {
                continue;
            }
            if (SECTION.matcher(first).matches() && numbers(cells).stream().noneMatch(number -> number > 0)
                    && !TRAILING_HOURS.matcher(first).matches()) {
                section = clip(first, TopicPlanItem.SECTION_MAX);
                continue;
            }
            int before = rows.size();
            if (header != null) {
                rowsWithHeader(line, cells, header, section, hoursPerPair, rows, warnings);
            } else {
                rowWithoutHeader(line, cells, section, hoursPerPair, rows, warnings);
            }
            if (rows.size() > MAX_TOPICS && before <= MAX_TOPICS) {
                warnings.add(new Warning(line, "У плані може бути не більше " + MAX_TOPICS + " тем."));
            }
        }
        return new Result(List.copyOf(rows), List.copyOf(warnings));
    }

    private static void rowsWithHeader(int line, List<String> cells, Header header, String section, int hoursPerPair,
                                       List<Row> rows, List<Warning> warnings) {
        String title = header.title() != null && header.title() < cells.size()
                && !cells.get(header.title()).isBlank() ? cells.get(header.title()) : longestText(cells);
        if (title == null) {
            warnings.add(new Warning(line, "Рядок без назви теми пропущено."));
            return;
        }
        title = clip(title, TopicPlanItem.TITLE_MAX);
        boolean any = false;
        for (Map.Entry<TopicKind, Integer> column : header.kinds().entrySet()) {
            Integer hours = hours(cells, column.getValue());
            if (hours != null && hours > 0) {
                rows.add(new Row(line, section, title, column.getKey(), Math.min(hours, TopicPlanItem.HOURS_MAX),
                        false));
                any = true;
            }
        }
        if (any) {
            return;
        }
        Integer total = header.total() == null ? null : hours(cells, header.total());
        if (total != null && total > 0) {
            rows.add(new Row(line, section, title, kindOf(title), Math.min(total, TopicPlanItem.HOURS_MAX), false));
            return;
        }
        rows.add(new Row(line, section, title, kindOf(title), hoursPerPair, true));
        warnings.add(new Warning(line, "Годин не вказано — узято одну пару (" + hoursPerPair + " год)."));
    }

    private static void rowWithoutHeader(int line, List<String> cells, String section, int hoursPerPair,
                                         List<Row> rows, List<Warning> warnings) {
        List<Integer> numbers = numbers(cells);
        String title = longestText(cells);
        if (cells.size() == 1 && numbers.isEmpty()) {
            Matcher trailing = TRAILING_HOURS.matcher(title);
            if (trailing.matches()) {
                title = trailing.group(1) != null ? trailing.group(1) : trailing.group(3);
                numbers.add(Integer.parseInt(trailing.group(2) != null ? trailing.group(2) : trailing.group(4)));
                title = title.replaceAll("[\\s(\\[;,–—-]+$", "");
            }
        }
        title = clip(title, TopicPlanItem.TITLE_MAX);
        List<Integer> positive = numbers.stream().filter(number -> number > 0).toList();
        if (positive.isEmpty()) {
            rows.add(new Row(line, section, title, kindOf(title), hoursPerPair, true));
            warnings.add(new Warning(line, "Годин не вказано — узято одну пару (" + hoursPerPair + " год)."));
            return;
        }
        int hours = positive.getLast();
        if (positive.size() > 1) {
            warnings.add(new Warning(line, "У рядку кілька чисел — узято останнє (" + hours + " год). Додайте рядок "
                    + "заголовків «Тема, Лекції, Практичні, Лабораторні», щоб розділити години за видами."));
        }
        rows.add(new Row(line, section, title, kindOf(title), Math.min(hours, TopicPlanItem.HOURS_MAX), false));
    }

    /** The numbers of a row, without a leading number cell (the topic's number). */
    private static List<Integer> numbers(List<String> cells) {
        List<Integer> numbers = new ArrayList<>();
        for (int c = 0; c < cells.size(); c++) {
            String cell = cells.get(c);
            if (c == 0 && cells.size() > 1 && NUMBERING.matcher(cell).matches()) {
                continue;
            }
            Matcher hours = HOURS_CELL.matcher(cell);
            if (hours.matches()) {
                numbers.add(Integer.parseInt(hours.group(1)));
            }
        }
        return numbers;
    }

    /** The kind a title names: «Лабораторна робота …» → LAB and so on; otherwise OTHER. */
    static TopicKind kindOf(String title) {
        String key = title.toLowerCase(Locale.ROOT);
        if (key.contains("лабораторн")) {
            return TopicKind.LAB;
        }
        if (key.contains("практичн")) {
            return TopicKind.PRACTICE;
        }
        if (key.contains("семінар")) {
            return TopicKind.SEMINAR;
        }
        if (key.contains("лекці")) {
            return TopicKind.LECTURE;
        }
        return TopicKind.OTHER;
    }

    private static List<String> cells(String line) {
        List<String> cells = new ArrayList<>();
        for (String cell : line.split("\t", -1)) {
            cells.add(cell.strip().replaceAll("\\s+", " "));
        }
        return cells;
    }

    /** A row whose cells name at least two kinds of classes (one of them lectures or labs) is a header. */
    private static Header header(List<String> cells) {
        Map<TopicKind, Integer> kinds = new EnumMap<>(TopicKind.class);
        Integer title = null;
        Integer total = null;
        for (int c = 0; c < cells.size(); c++) {
            String key = cells.get(c).toLowerCase(Locale.ROOT);
            TopicKind kind = key.startsWith("лекц") ? TopicKind.LECTURE : key.startsWith("практ") ? TopicKind.PRACTICE
                    : key.startsWith("лаб") ? TopicKind.LAB : key.startsWith("сем") ? TopicKind.SEMINAR : null;
            if (kind != null && !kinds.containsKey(kind)) {
                kinds.put(kind, c);
            } else if (title == null && (key.startsWith("тема") && key.length() <= 20 || key.startsWith("назва")
                    || key.startsWith("зміст"))) {
                title = c;
            } else if (total == null && (key.startsWith("всього") || key.startsWith("усього") || key.startsWith("разом")
                    || key.startsWith("кількість год") || key.equals("год") || key.equals("години"))) {
                total = c;
            }
        }
        boolean header = kinds.size() >= 2 || kinds.size() == 1 && (title != null || total != null);
        return header && cells.stream().noneMatch(cell -> HOURS_CELL.matcher(cell).matches())
                ? new Header(kinds, title, total) : null;
    }

    private static Integer hours(List<String> cells, int column) {
        if (column >= cells.size()) {
            return null;
        }
        String cell = cells.get(column);
        if (EMPTY_CELL.matcher(cell).matches()) {
            return 0;
        }
        Matcher matcher = HOURS_CELL.matcher(cell);
        return matcher.matches() ? Integer.parseInt(matcher.group(1)) : null;
    }

    private static String firstText(List<String> cells) {
        return cells.stream().filter(TopicPasteParser::isText).findFirst().orElse(null);
    }

    private static String longestText(List<String> cells) {
        String longest = null;
        for (String cell : cells) {
            if (isText(cell) && (longest == null || cell.length() > longest.length())) {
                longest = cell;
            }
        }
        return longest;
    }

    private static boolean isText(String cell) {
        return !cell.isBlank() && !HOURS_CELL.matcher(cell).matches() && !NUMBERING.matcher(cell).matches()
                && !EMPTY_CELL.matcher(cell).matches();
    }

    private static String clip(String text, int max) {
        return text.length() <= max ? text : text.substring(0, max).strip();
    }
}
