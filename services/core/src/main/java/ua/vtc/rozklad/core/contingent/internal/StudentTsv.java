package ua.vtc.rozklad.core.contingent.internal;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import ua.vtc.rozklad.core.catalog.CatalogText;
import ua.vtc.rozklad.core.contingent.Funding;

/**
 * Parses a list of students pasted from Google Sheets or Excel (tab-separated). Columns: ПІБ, номер залікової
 * книжки, e-mail, фінансування, підгрупа; every column after ПІБ may be empty or missing at the end of a row.
 * <ul>
 *   <li>A header row («ПІБ», «Прізвище…», «Студент») maps the columns by their titles, in any order.</li>
 *   <li>Without a header the columns are positional; when the second column of some row holds an e-mail, the
 *       paste has no record book column (ПІБ, e-mail, фінансування, підгрупа).</li>
 *   <li>A leading row number column («1», «2.») is dropped.</li>
 * </ul>
 * Each row keeps its own errors (column key + Ukrainian message), so the dry run can show them all at once.
 */
public final class StudentTsv {

    public static final int MAX_ROWS = 200;

    public static final String NAME = "name";
    public static final String RECORD_BOOK = "recordBookNo";
    public static final String EMAIL = "email";
    public static final String FUNDING = "funding";
    public static final String SUBGROUP = "subgroup";

    private static final List<String> WITH_RECORD_BOOK = List.of(NAME, RECORD_BOOK, EMAIL, FUNDING, SUBGROUP);
    private static final List<String> WITHOUT_RECORD_BOOK = List.of(NAME, EMAIL, FUNDING, SUBGROUP);

    private static final Pattern ROW_NUMBER = Pattern.compile("\\d{1,3}\\.?");
    private static final Pattern EMAIL_FORMAT = Pattern.compile("[^\\s@]+@[^\\s@]+\\.[^\\s@]+");
    private static final Pattern DIGITS = Pattern.compile("\\d+");
    private static final Pattern HAS_DIGIT = Pattern.compile(".*\\d.*");
    private static final int MAX_NAME_PART = 100;
    private static final int MAX_RECORD_BOOK = 32;
    private static final int MAX_EMAIL = 254;

    private static final Map<String, Funding> FUNDING_WORDS = Map.ofEntries(
            Map.entry("бюджет", Funding.REGIONAL_ORDER), Map.entry("б", Funding.REGIONAL_ORDER),
            Map.entry("регіональне замовлення", Funding.REGIONAL_ORDER), Map.entry("рз", Funding.REGIONAL_ORDER),
            Map.entry("державне замовлення", Funding.REGIONAL_ORDER), Map.entry("держзамовлення", Funding.REGIONAL_ORDER),
            Map.entry("дз", Funding.REGIONAL_ORDER), Map.entry("regional_order", Funding.REGIONAL_ORDER),
            Map.entry("контракт", Funding.CONTRACT), Map.entry("к", Funding.CONTRACT),
            Map.entry("contract", Funding.CONTRACT),
            Map.entry("інше", Funding.OTHER), Map.entry("other", Funding.OTHER));

    private StudentTsv() {
    }

    /** One problem of a row: {@code column} is one of the column keys of this class. */
    public record RowError(String column, String message) {
    }

    /** A parsed data row; {@code line} is 1-based in the pasted text. */
    public record Row(int line, String lastName, String firstName, String middleName, String recordBookNo,
                      String email, Funding funding, Integer subgroup, List<RowError> errors) {

        public String fullName() {
            if (lastName == null) {
                return null;
            }
            return middleName == null ? lastName + " " + firstName : lastName + " " + firstName + " " + middleName;
        }

        public boolean valid() {
            return errors.isEmpty();
        }
    }

    /** Rows of the paste, header and blank lines skipped; duplicates inside the paste are row errors. */
    public static List<Row> parse(String text) {
        List<Line> lines = lines(text);
        List<String> layout = null;
        if (!lines.isEmpty()) {
            layout = header(lines.getFirst().cells()).orElse(null);
            if (layout != null) {
                lines = lines.subList(1, lines.size());
            }
        }
        if (layout == null) {
            boolean emailSecond = lines.stream().anyMatch(line -> line.cells().size() > 1
                    && line.cells().get(1).contains("@"));
            layout = emailSecond ? WITHOUT_RECORD_BOOK : WITH_RECORD_BOOK;
        }
        List<Row> rows = new ArrayList<>(lines.size());
        for (Line line : lines) {
            rows.add(row(line, layout));
        }
        return markDuplicates(rows);
    }

    /** Funding from a word of the paste («бюджет», «контракт», «к», …); empty when unknown. */
    public static Optional<Funding> funding(String raw) {
        String key = CatalogText.clean(raw).toLowerCase(Locale.ROOT).replace(".", "").strip();
        Funding byWord = FUNDING_WORDS.get(key);
        return Optional.ofNullable(byWord);
    }

    private record Line(int number, List<String> cells) {
    }

    private static List<Line> lines(String text) {
        List<Line> lines = new ArrayList<>();
        String[] raw = text.split("\\r?\\n|\\r", -1);
        for (int i = 0; i < raw.length; i++) {
            List<String> cells = new ArrayList<>();
            for (String cell : raw[i].split("\t", -1)) {
                cells.add(unquote(cell));
            }
            if (cells.stream().allMatch(String::isEmpty)) {
                continue;
            }
            // номер рядка з таблиці («1», «2.») — не ПІБ, відкидаємо
            if (cells.size() > 1 && ROW_NUMBER.matcher(cells.getFirst()).matches()) {
                cells.removeFirst();
            }
            lines.add(new Line(i + 1, cells));
        }
        return lines;
    }

    private static String unquote(String cell) {
        String value = cell.strip();
        if (value.length() >= 2 && value.startsWith("\"") && value.endsWith("\"")) {
            value = value.substring(1, value.length() - 1).replace("\"\"", "\"").strip();
        }
        return CatalogText.clean(value);
    }

    private static Optional<List<String>> header(List<String> cells) {
        if (cells.isEmpty() || column(cells.getFirst()) == null && !isIndexTitle(cells.getFirst())) {
            return Optional.empty();
        }
        List<String> layout = new ArrayList<>(cells.size());
        boolean hasName = false;
        for (String cell : cells) {
            String column = column(cell);
            hasName |= NAME.equals(column);
            layout.add(column);
        }
        if (!hasName) {
            return Optional.empty();
        }
        // заголовок «№» стоїть над номерами рядків, які lines() уже відкинув
        if (isIndexTitle(cells.getFirst())) {
            layout.removeFirst();
        }
        return Optional.of(layout);
    }

    private static boolean isIndexTitle(String cell) {
        String key = cell.toLowerCase(Locale.ROOT).strip();
        return key.equals("№") || key.equals("№ з/п") || key.equals("n");
    }

    private static String column(String title) {
        String key = CatalogText.normalize(title);
        if (key.contains("піб") || key.startsWith("прізвище") || key.startsWith("студент")) {
            return NAME;
        }
        if (key.contains("залік") || key.contains("книжк")) {
            return RECORD_BOOK;
        }
        if (key.contains("mail") || key.contains("пошт")) {
            return EMAIL;
        }
        if (key.contains("фінанс")) {
            return FUNDING;
        }
        if (key.contains("підгруп")) {
            return SUBGROUP;
        }
        return null;
    }

    private static Row row(Line line, List<String> layout) {
        Map<String, String> values = new HashMap<>();
        for (int i = 0; i < layout.size() && i < line.cells().size(); i++) {
            if (layout.get(i) != null && !line.cells().get(i).isEmpty()) {
                values.putIfAbsent(layout.get(i), line.cells().get(i));
            }
        }
        List<RowError> errors = new ArrayList<>();
        String[] name = name(values.get(NAME), errors);
        String recordBook = values.get(RECORD_BOOK);
        if (recordBook != null && recordBook.length() > MAX_RECORD_BOOK) {
            errors.add(new RowError(RECORD_BOOK, "Номер залікової книжки задовгий: до %d символів."
                    .formatted(MAX_RECORD_BOOK)));
        }
        String email = values.get(EMAIL);
        if (email != null && (email.length() > MAX_EMAIL || !EMAIL_FORMAT.matcher(email).matches())) {
            errors.add(new RowError(EMAIL, "Некоректна адреса e-mail «%s».".formatted(email)));
        }
        Funding funding = null;
        String fundingText = values.get(FUNDING);
        if (fundingText != null) {
            funding = funding(fundingText).orElse(null);
            if (funding == null) {
                errors.add(new RowError(FUNDING, "Невідоме фінансування «%s»: вкажіть «бюджет», «контракт» або «інше»."
                        .formatted(fundingText)));
            }
        }
        Integer subgroup = null;
        String subgroupText = values.get(SUBGROUP);
        if (subgroupText != null) {
            subgroup = subgroup(subgroupText);
            if (subgroup == null) {
                errors.add(new RowError(SUBGROUP, "Підгрупа «%s» має бути числом від 1 до 9.".formatted(subgroupText)));
            }
        }
        return new Row(line.number(), name[0], name[1], name[2], recordBook, email, funding, subgroup, errors);
    }

    private static String[] name(String raw, List<RowError> errors) {
        String[] parts = new String[3];
        if (raw == null) {
            errors.add(new RowError(NAME, "Вкажіть ПІБ студента."));
            return parts;
        }
        if (HAS_DIGIT.matcher(raw).matches() || raw.contains("@")) {
            errors.add(new RowError(NAME, "ПІБ «%s» схоже на інше поле: перевірте порядок стовпців.".formatted(raw)));
            return parts;
        }
        String[] words = raw.split(" ");
        if (words.length < 2) {
            errors.add(new RowError(NAME, "Вкажіть прізвище та ім'я: «%s».".formatted(raw)));
            return parts;
        }
        parts[0] = words[0];
        parts[1] = words[1];
        parts[2] = words.length > 2 ? String.join(" ", List.of(words).subList(2, words.length)) : null;
        for (String part : parts) {
            if (part != null && part.length() > MAX_NAME_PART) {
                errors.add(new RowError(NAME, "Частина ПІБ задовга: до %d символів.".formatted(MAX_NAME_PART)));
                return new String[3];
            }
        }
        return parts;
    }

    private static Integer subgroup(String raw) {
        Matcher digits = DIGITS.matcher(raw);
        if (!digits.find()) {
            return null;
        }
        String number = digits.group();
        if (digits.find() || number.length() > 1) {
            return null;
        }
        int value = Integer.parseInt(number);
        return value >= 1 ? value : null;
    }

    private static List<Row> markDuplicates(List<Row> rows) {
        Map<String, Integer> recordBooks = new HashMap<>();
        Map<String, Integer> emails = new HashMap<>();
        Map<String, Integer> names = new HashMap<>();
        List<Row> result = new ArrayList<>(rows.size());
        for (Row row : rows) {
            List<RowError> errors = new ArrayList<>(row.errors());
            duplicate(recordBooks, row.recordBookNo() == null ? null : row.recordBookNo().toLowerCase(Locale.ROOT),
                    row.line(), RECORD_BOOK, "Номер залікової книжки вже є в рядку %d.", errors);
            duplicate(emails, row.email() == null ? null : row.email().toLowerCase(Locale.ROOT), row.line(), EMAIL,
                    "Цей e-mail уже є в рядку %d.", errors);
            // однакові ПІБ без залікової чи пошти не розрізнити: це повтор рядка
            if (row.recordBookNo() == null && row.email() == null && row.lastName() != null) {
                duplicate(names, CatalogText.normalize(row.fullName()), row.line(), NAME,
                        "Цей студент уже є в рядку %d. Якщо це тезки, додайте номери залікових книжок.", errors);
            } else if (row.lastName() != null) {
                names.putIfAbsent(CatalogText.normalize(row.fullName()), row.line());
            }
            result.add(new Row(row.line(), row.lastName(), row.firstName(), row.middleName(), row.recordBookNo(),
                    row.email(), row.funding(), row.subgroup(), List.copyOf(errors)));
        }
        return result;
    }

    private static void duplicate(Map<String, Integer> seen, String key, int line, String column, String message,
                                  List<RowError> errors) {
        if (key == null) {
            return;
        }
        Integer first = seen.putIfAbsent(key, line);
        if (first != null) {
            errors.add(new RowError(column, message.formatted(first)));
        }
    }
}
