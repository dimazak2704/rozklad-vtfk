package ua.vtc.rozklad.core.journal.internal.sheets;

import java.util.Locale;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import ua.vtc.rozklad.contracts.LessonKind;

/**
 * Reads a column header of a Sheets journal the way teachers write them: a date without a year in many spellings
 * («24.09», «24.вер.», «01.Жов», «24/09», «24.IX», «24 вересня», a US-style «09.24» when the second number cannot be a
 * month, a full «24.09.2026» or a cell Sheets stored as a date), with an optional pair («24.09 (2)», «24.09/2»,
 * «24.09 2п») and lesson kind («24.09 лаб»); or one of the structural columns: the student column («ПІБ»), row
 * numbers («№»), control periods («КП», «КП1», «1 КП», «К.П.»), modules («М.1»), lab works («Л.р.1»), the semester
 * mark («Сем.»), the exam («Екз», «Залік») and averages («Сер.»). Pure and stateless.
 */
final class HeaderNormaliser {

    /** What a header says. */
    enum Type {
        DATE, CONTROL_PERIOD, MODULE, LAB, SEMESTER, EXAM, AVERAGE, NAME, NUMBER, UNKNOWN, EMPTY
    }

    /**
     * A read header. {@code day}/{@code month}/{@code year} for {@link Type#DATE} ({@code year} {@code null} when the
     * header has none); {@code pair} and {@code kind} are hints of a dated header; {@code number} is the ordinal of a
     * control period, module or lab work ({@code null}: none written).
     */
    record Token(Type type, Integer day, Integer month, Integer year, Integer pair, LessonKind kind, Integer number) {

        static final Token EMPTY = of(Type.EMPTY, null);
        static final Token UNKNOWN = of(Type.UNKNOWN, null);

        static Token of(Type type, Integer number) {
            return new Token(type, null, null, null, null, null, number);
        }

        static Token date(int day, int month, Integer year, Integer pair, LessonKind kind) {
            return new Token(Type.DATE, day, month, year, pair, kind, null);
        }

        boolean dated() {
            return type == Type.DATE;
        }
    }

    private static final Map<String, Integer> MONTHS = Map.ofEntries(
            Map.entry("січ", 1), Map.entry("лют", 2), Map.entry("бер", 3), Map.entry("кві", 4), Map.entry("тра", 5),
            Map.entry("чер", 6), Map.entry("лип", 7), Map.entry("сер", 8), Map.entry("вер", 9), Map.entry("жов", 10),
            Map.entry("лис", 11), Map.entry("гру", 12));
    private static final String[] ROMAN = {"i", "ii", "iii", "iv", "v", "vi", "vii", "viii", "ix", "x", "xi", "xii"};

    private static final Pattern ISO = Pattern.compile("^(\\d{4})-(\\d{1,2})-(\\d{1,2})(.*)$");
    private static final Pattern NUMERIC = Pattern.compile("^(\\d{1,2})\\s*[./]\\s*(\\d{1,2})(?:[./](\\d{4}|\\d{2})(?!\\d))?(.*)$");
    private static final Pattern WORD_MONTH = Pattern.compile("^(\\d{1,2})[\\s./-]*([а-яіїєґ]{3,})\\.?(.*)$");
    private static final Pattern ROMAN_MONTH = Pattern.compile("^(\\d{1,2})\\s*[./]\\s*(x{0,1}i{0,3}v?i{0,3}x?)\\.?(?![a-z])(.*)$");
    private static final Pattern PAIR_IN_BRACKETS = Pattern.compile("\\((\\d)\\)");
    private static final Pattern PAIR_AFTER_SLASH = Pattern.compile("^\\s*[/\\\\]\\s*(\\d)(?!\\d)");
    private static final Pattern PAIR_WORD = Pattern.compile("(?:^|\\s|-)(\\d)\\s*(?:п|пара|-?а\\s*пара)(?![а-яіїєґ])|(?:^|\\s)п\\.?\\s*(\\d)(?!\\d)");
    private static final Pattern COMPACT_NUMBERED = Pattern.compile("^(\\d*)([а-яіїєґ/]+)(\\d*)$");

    private HeaderNormaliser() {
    }

    static Token read(String raw) {
        if (raw == null || raw.isBlank()) {
            return Token.EMPTY;
        }
        String text = raw.strip().toLowerCase(Locale.ROOT).replace(' ', ' ');
        Token date = date(text);
        if (date != null) {
            return date;
        }
        return structural(text);
    }

    /** A dated header, or {@code null}. */
    static Token date(String text) {
        Matcher iso = ISO.matcher(text);
        if (iso.matches()) {
            return dated(Integer.parseInt(iso.group(3)), Integer.parseInt(iso.group(2)),
                    Integer.parseInt(iso.group(1)), iso.group(4));
        }
        Matcher numeric = NUMERIC.matcher(text);
        if (numeric.matches()) {
            int first = Integer.parseInt(numeric.group(1));
            int second = Integer.parseInt(numeric.group(2));
            Integer year = numeric.group(3) == null ? null : year(numeric.group(3));
            if (second > 12 && first <= 12) {
                // «09.13»: Sheets з англійською локаллю пише місяць першим
                return dated(second, first, year, numeric.group(4));
            }
            return dated(first, second, year, numeric.group(4));
        }
        Matcher word = WORD_MONTH.matcher(text);
        if (word.matches()) {
            Integer month = MONTHS.get(word.group(2).substring(0, 3));
            if (month != null) {
                return dated(Integer.parseInt(word.group(1)), month, null, word.group(3));
            }
        }
        Matcher roman = ROMAN_MONTH.matcher(text);
        if (roman.matches() && !roman.group(2).isEmpty()) {
            for (int m = 0; m < ROMAN.length; m++) {
                if (ROMAN[m].equals(roman.group(2))) {
                    return dated(Integer.parseInt(roman.group(1)), m + 1, null, roman.group(3));
                }
            }
        }
        return null;
    }

    private static Token dated(int day, int month, Integer year, String rest) {
        if (month < 1 || month > 12 || day < 1 || day > 31) {
            return null;
        }
        if (year != null && (year < 2000 || year > 2100)) {
            return null;
        }
        String tail = rest == null ? "" : rest.strip();
        return Token.date(day, month, year, pair(tail), kind(tail));
    }

    private static Integer year(String digits) {
        int value = Integer.parseInt(digits);
        return digits.length() == 2 ? 2000 + value : value;
    }

    /** «(2)», «/2», «2п», «2 пара», «п2» after the date. */
    static Integer pair(String tail) {
        if (tail.isEmpty()) {
            return null;
        }
        Matcher brackets = PAIR_IN_BRACKETS.matcher(tail);
        if (brackets.find()) {
            return Integer.parseInt(brackets.group(1));
        }
        Matcher slash = PAIR_AFTER_SLASH.matcher(tail);
        if (slash.find()) {
            return Integer.parseInt(slash.group(1));
        }
        Matcher word = PAIR_WORD.matcher(tail);
        if (word.find()) {
            return Integer.parseInt(word.group(1) != null ? word.group(1) : word.group(2));
        }
        return null;
    }

    /** «лек», «пр», «лаб», «л/р», «сем» after the date. */
    static LessonKind kind(String tail) {
        String compact = tail.replaceAll("[\\s.()]", "");
        if (compact.contains("лаб") || compact.contains("лр") || compact.contains("л/р")) {
            return LessonKind.LAB;
        }
        if (compact.contains("пр")) {
            return LessonKind.PRACTICE;
        }
        if (compact.contains("лек")) {
            return LessonKind.LECTURE;
        }
        if (compact.contains("сем")) {
            return LessonKind.SEMINAR;
        }
        return null;
    }

    private static Token structural(String text) {
        String compact = text.replaceAll("[\\s.,:_\\-]", "").replace('i', 'і');
        if (compact.isEmpty()) {
            return Token.UNKNOWN;
        }
        if (compact.startsWith("№") || compact.equals("#") || compact.equals("n") || compact.equals("nn")
                || compact.equals("зп") || compact.equals("з/п")) {
            return Token.of(Type.NUMBER, null);
        }
        if (compact.equals("піб") || compact.startsWith("прізвище") || compact.startsWith("студент")
                || compact.equals("фіо") || compact.startsWith("пібстудента")) {
            return Token.of(Type.NAME, null);
        }
        if (compact.startsWith("контрольнаточка") || compact.startsWith("конточка")
                || compact.startsWith("контрольнийперіод")) {
            return Token.of(Type.CONTROL_PERIOD, trailingNumber(compact));
        }
        if (compact.startsWith("середн") || compact.equals("сер") || compact.equals("ср") || compact.equals("србал")
                || compact.equals("серб")) {
            return Token.of(Type.AVERAGE, null);
        }
        if (compact.startsWith("семестр") || compact.equals("сем") || compact.startsWith("підсумк")
                || compact.equals("підс") || compact.equals("річна")) {
            return Token.of(Type.SEMESTER, null);
        }
        if (compact.startsWith("екз") || compact.startsWith("іспит") || compact.startsWith("залік")
                || compact.equals("зал") || compact.equals("дпа")) {
            return Token.of(Type.EXAM, null);
        }
        if (compact.startsWith("модуль")) {
            return Token.of(Type.MODULE, trailingNumber(compact));
        }
        if (compact.startsWith("лабораторна") || compact.startsWith("лабробота")) {
            return Token.of(Type.LAB, trailingNumber(compact));
        }
        Matcher numbered = COMPACT_NUMBERED.matcher(compact);
        if (numbered.matches()) {
            String letters = numbered.group(2);
            String digits = !numbered.group(3).isEmpty() ? numbered.group(3) : numbered.group(1);
            Integer number = digits.isEmpty() ? null : Integer.parseInt(digits);
            switch (letters) {
                case "кп", "кт" -> {
                    return Token.of(Type.CONTROL_PERIOD, number);
                }
                case "м", "пмк", "мк" -> {
                    return Token.of(Type.MODULE, number);
                }
                case "лр", "л/р", "лаб" -> {
                    return Token.of(Type.LAB, number);
                }
                default -> {
                    return Token.UNKNOWN;
                }
            }
        }
        return Token.UNKNOWN;
    }

    private static Integer trailingNumber(String compact) {
        Matcher digits = Pattern.compile("(\\d+)$").matcher(compact);
        return digits.find() ? Integer.parseInt(digits.group(1)) : null;
    }

    /** A month name alone («вересень», «жовт.», «IX»), for a band of months above a row of day numbers. */
    static Integer monthName(String raw) {
        if (raw == null || raw.isBlank()) {
            return null;
        }
        String text = raw.strip().toLowerCase(Locale.ROOT).replaceAll("[.\\s]", "");
        if (text.length() >= 3 && text.chars().allMatch(Character::isLetter)) {
            Integer month = MONTHS.get(text.substring(0, 3));
            if (month != null) {
                return month;
            }
        }
        for (int m = 0; m < ROMAN.length; m++) {
            if (ROMAN[m].equals(text)) {
                return m + 1;
            }
        }
        return null;
    }
}
