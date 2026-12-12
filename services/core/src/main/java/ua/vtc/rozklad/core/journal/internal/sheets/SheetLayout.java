package ua.vtc.rozklad.core.journal.internal.sheets;

import java.time.DateTimeException;
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.List;
import java.util.Objects;
import java.util.Optional;
import java.util.regex.Pattern;
import ua.vtc.rozklad.core.journal.internal.sheets.HeaderNormaliser.Token;
import ua.vtc.rozklad.core.journal.internal.sheets.HeaderNormaliser.Type;

/**
 * Where the journal sits in a sheet: the header row (or a band of months above a row of day numbers), the student
 * column and the student rows, with every column's header read by {@link HeaderNormaliser} and its date completed
 * with the year of the semester. Rows whose student cell does not look like a name (a group average, a teacher's
 * signature, an empty line) are not student rows.
 *
 * @param sheetName  the sheet's name in the file
 * @param headerRow  0-based row of the headers
 * @param nameColumn 0-based student column
 * @param columns    every non-empty column right of the student column except the name column itself
 * @param rows       the student rows in file order
 */
record SheetLayout(String sheetName, int headerRow, int nameColumn, List<Column> columns, List<StudentRow> rows) {

    /** How far above the header a header can start (titles, the group, the teacher). */
    static final int HEADER_SEARCH_ROWS = 15;
    /** A date without a year belongs to the semester when it falls in it with this margin (days). */
    static final int YEAR_MARGIN_DAYS = 31;

    private static final Pattern NAME_LIKE = Pattern.compile(
            "^[\\p{L}][\\p{L}'’ʼ`\\-]*(?:\\s+[\\p{L}][\\p{L}'’ʼ`\\-.]*\\.?)+$");
    /** First words of summary rows under the students («Середній бал групи», «Всього пропусків», «Викладач …»). */
    private static final List<String> NOT_NAMES = List.of("середн", "всього", "разом", "усього", "викладач",
            "куратор", "підпис", "кількість", "пропуск", "успішн", "якість", "дата", "група");
    private static final Pattern DAY_NUMBER = Pattern.compile("^\\d{1,2}$");

    SheetLayout {
        Objects.requireNonNull(sheetName, "sheetName");
        columns = List.copyOf(columns);
        rows = List.copyOf(rows);
    }

    /**
     * One column of the sheet.
     *
     * @param index  0-based
     * @param header the header text (a month band joined: «вересень 12»)
     * @param token  what the header says
     * @param date   the full date of a dated header in the semester, otherwise {@code null}
     */
    record Column(int index, String header, Token token, LocalDate date) {
    }

    /** A student row: 0-based row index and the student cell as written. */
    record StudentRow(int row, String name) {
    }

    long datedColumns() {
        return columns.stream().filter(c -> c.date() != null).count();
    }

    /**
     * The layout of the sheet, or empty when it has no header with at least one dated column, or no student column
     * with at least one name-like row.
     */
    static Optional<SheetLayout> detect(SheetsWorkbook.Sheet sheet, LocalDate semesterStart, LocalDate semesterEnd) {
        int limit = Math.min(HEADER_SEARCH_ROWS, sheet.rows().size());
        Header best = null;
        for (int r = 0; r < limit; r++) {
            Header candidate = header(sheet, r, semesterStart, semesterEnd);
            if (candidate != null && (best == null || candidate.dated() > best.dated())) {
                best = candidate;
            }
        }
        if (best == null || best.dated() == 0) {
            return Optional.empty();
        }
        int nameColumn = nameColumn(sheet, best);
        if (nameColumn < 0) {
            return Optional.empty();
        }
        List<StudentRow> rows = new ArrayList<>();
        for (int r = best.row() + 1; r < sheet.rows().size(); r++) {
            String name = sheet.cell(r, nameColumn);
            if (looksLikeName(name)) {
                rows.add(new StudentRow(r, name));
            }
        }
        if (rows.isEmpty()) {
            return Optional.empty();
        }
        int finalName = nameColumn;
        List<Column> columns = best.columns().stream()
                .filter(c -> c.index() != finalName)
                .filter(c -> c.token().type() != Type.EMPTY || hasValues(sheet, rows, c.index()))
                .toList();
        return Optional.of(new SheetLayout(sheet.name(), best.row(), nameColumn, columns, rows));
    }

    /** The header read at {@code row}: plain, or the row of day numbers under a band of months at {@code row}. */
    private static Header header(SheetsWorkbook.Sheet sheet, int row, LocalDate start, LocalDate end) {
        List<String> cells = sheet.rows().get(row);
        if (cells.isEmpty()) {
            return null;
        }
        Header band = monthBand(sheet, row, start, end);
        if (band != null) {
            return band;
        }
        List<Column> columns = new ArrayList<>();
        int dated = 0;
        for (int c = 0; c < cells.size(); c++) {
            Token token = HeaderNormaliser.read(cells.get(c));
            LocalDate date = token.dated() ? inSemester(token, start, end) : null;
            if (date != null) {
                dated++;
            }
            columns.add(new Column(c, cells.get(c), token, date));
        }
        return new Header(row, columns, dated);
    }

    /** Months at {@code row} (a merged cell repeats over its days) and day numbers at {@code row + 1}. */
    private static Header monthBand(SheetsWorkbook.Sheet sheet, int row, LocalDate start, LocalDate end) {
        if (row + 1 >= sheet.rows().size()) {
            return null;
        }
        List<String> months = sheet.rows().get(row);
        List<String> days = sheet.rows().get(row + 1);
        boolean anyMonth = months.stream().anyMatch(cell -> HeaderNormaliser.monthName(cell) != null);
        long dayNumbers = days.stream().filter(cell -> DAY_NUMBER.matcher(cell).matches()).count();
        // рядок із датами — не смуга місяців («Сер.» — це середній бал), а рядок студента — не рядок днів
        boolean datedBand = months.stream().anyMatch(cell -> HeaderNormaliser.read(cell).dated());
        boolean studentRow = days.stream().anyMatch(SheetLayout::looksLikeName);
        if (!anyMonth || dayNumbers < 2 || datedBand || studentRow) {
            return null;
        }
        List<Column> columns = new ArrayList<>();
        int dated = 0;
        Integer month = null;
        int width = Math.max(months.size(), days.size());
        for (int c = 0; c < width; c++) {
            String monthCell = c < months.size() ? months.get(c) : "";
            Integer named = HeaderNormaliser.monthName(monthCell);
            if (named != null) {
                month = named;
            }
            String dayCell = c < days.size() ? days.get(c) : "";
            if (month != null && DAY_NUMBER.matcher(dayCell).matches()) {
                int day = Integer.parseInt(dayCell);
                Token token = day >= 1 && day <= 31 ? Token.date(day, month, null, null, null) : Token.UNKNOWN;
                LocalDate date = token.dated() ? inSemester(token, start, end) : null;
                if (date != null) {
                    dated++;
                }
                columns.add(new Column(c, (monthCell + " " + dayCell).strip(), token, date));
            } else {
                String text = !dayCell.isEmpty() ? dayCell : monthCell;
                Token token = named != null && dayCell.isEmpty() ? Token.UNKNOWN : HeaderNormaliser.read(text);
                columns.add(new Column(c, text, token, null));
            }
        }
        return new Header(row + 1, columns, dated);
    }

    /**
     * The date of a header in the semester: a written year must fall within the semester with
     * {@value #YEAR_MARGIN_DAYS} days of margin; otherwise the year of the semester's start or end whose date does.
     */
    static LocalDate inSemester(Token token, LocalDate start, LocalDate end) {
        LocalDate from = start.minusDays(YEAR_MARGIN_DAYS);
        LocalDate to = end.plusDays(YEAR_MARGIN_DAYS);
        if (token.year() != null) {
            LocalDate date = date(token.year(), token.month(), token.day());
            return date != null && !date.isBefore(from) && !date.isAfter(to) ? date : null;
        }
        LocalDate best = null;
        for (int year = start.getYear(); year <= end.getYear(); year++) {
            LocalDate date = date(year, token.month(), token.day());
            if (date != null && !date.isBefore(from) && !date.isAfter(to)
                    && (best == null || distance(date, start, end) < distance(best, start, end))) {
                best = date;
            }
        }
        return best;
    }

    private static long distance(LocalDate date, LocalDate start, LocalDate end) {
        if (date.isBefore(start)) {
            return ChronoUnit.DAYS.between(date, start);
        }
        return date.isAfter(end) ? ChronoUnit.DAYS.between(end, date) : 0;
    }

    private static LocalDate date(int year, int month, int day) {
        try {
            return LocalDate.of(year, month, day);
        } catch (DateTimeException invalid) {
            return null;
        }
    }

    /** The «ПІБ» column, else the undated column left of the first dated one with the most name-like cells. */
    private static int nameColumn(SheetsWorkbook.Sheet sheet, Header header) {
        for (Column column : header.columns()) {
            if (column.token().type() == Type.NAME) {
                return column.index();
            }
        }
        int firstDated = header.columns().stream().filter(c -> c.date() != null).mapToInt(Column::index).min()
                .orElse(sheet.width());
        int best = -1;
        int bestCount = 0;
        for (int c = 0; c < firstDated; c++) {
            int count = 0;
            for (int r = header.row() + 1; r < sheet.rows().size(); r++) {
                if (looksLikeName(sheet.cell(r, c))) {
                    count++;
                }
            }
            if (count > bestCount) {
                best = c;
                bestCount = count;
            }
        }
        return best;
    }

    /** Two or more words of letters («Прізвище Ім'я», «Прізвище І.П.»); no digits. */
    static boolean looksLikeName(String cell) {
        if (cell == null || cell.length() < 3 || cell.length() > 120) {
            return false;
        }
        String text = cell.strip().replaceAll("\\s+", " ").replaceAll("\\.(?=\\p{L})", ". ");
        if (!NAME_LIKE.matcher(text).matches()) {
            return false;
        }
        String first = text.substring(0, text.indexOf(' ')).toLowerCase(java.util.Locale.ROOT);
        return NOT_NAMES.stream().noneMatch(first::startsWith);
    }

    private static boolean hasValues(SheetsWorkbook.Sheet sheet, List<StudentRow> rows, int column) {
        return rows.stream().anyMatch(row -> !sheet.cell(row.row(), column).isEmpty());
    }

    private record Header(int row, List<Column> columns, int dated) {
    }
}
