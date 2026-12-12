package ua.vtc.rozklad.core.contingent.internal.roster;

import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import java.util.regex.Pattern;
import ua.vtc.rozklad.core.contingent.RosterLayoutAdvisor.MaskedSheet;

/**
 * Turns a group list into cell shapes for the AI (ROADMAP §5.7, the input of the {@code STUDENT_LIST_LAYOUT} prompt):
 * no name, record book, e-mail, phone, date or free text leaves core, only what the layout needs.
 * <ul>
 *   <li>A cell that looks like a name becomes a pseudonym {@code [S1]}, {@code [S2]}, … — one per row, the first
 *       name cell of the row; the other name parts of that row become {@code [NAME]}, initials {@code [NAME]}.</li>
 *   <li>{@code [EMAIL]}, {@code [PHONE]}, {@code [DATE]}; a code with four or more digits {@code [RECORD_BOOK]},
 *       longer digit runs {@code [NUMBER]}; numbers up to three digits stay (running numbers, subgroups).</li>
 *   <li>Group codes and cells made only of vocabulary words (titles, headers, funding) stay verbatim, dotted
 *       abbreviations without dots («П.І.Б.» → «ПІБ»), unless a word is a name of the target groups' roster.</li>
 *   <li>Anything else becomes {@code [TEXT]}; in a header row a single unknown capitalised word is {@code [TEXT]}
 *       as well (not a pseudonym), so the AI still sees a header.</li>
 * </ul>
 * Only the first {@value #MAX_ROWS} rows and {@value #MAX_COLUMNS} columns of at most {@value #MAX_SHEETS} filled
 * sheets are sent; sheet names that are not plain («Аркуш1», «Список», a group code) become {@code [SHEET1]}, …
 * The file name is never sent.
 */
final class ShapeMasker {

    static final int MAX_ROWS = 30;
    static final int MAX_COLUMNS = 20;
    static final int MAX_SHEETS = 6;

    static final String NAME = "[NAME]";
    static final String EMAIL = "[EMAIL]";
    static final String PHONE = "[PHONE]";
    static final String DATE = "[DATE]";
    static final String RECORD_BOOK = "[RECORD_BOOK]";
    static final String NUMBER = "[NUMBER]";
    static final String TEXT = "[TEXT]";

    private static final Pattern DIGITS = Pattern.compile("\\d+");
    private static final Pattern PLAIN_SHEET = Pattern.compile("(?iu)(аркуш|лист|sheet|csv)\\s*\\d{0,3}");
    private static final Pattern DOTTED = Pattern.compile("(?<=\\p{Lu})\\.(?=\\p{Lu}|$)");

    private final GroupCodes codes;
    private final Set<String> roster;
    private int pseudonyms;

    /**
     * @param codes  group codes kept verbatim
     * @param roster normalized name words of the target groups' students: a vocabulary cell with one of them is
     *               masked anyway
     */
    ShapeMasker(GroupCodes codes, Set<String> roster) {
        this.codes = codes;
        this.roster = Set.copyOf(roster);
    }

    /** The masked sheets and, for each, its index in the workbook. */
    record Masked(List<MaskedSheet> sheets, List<Integer> indexes) {

        /** The workbook index of a sheet name from the AI ({@code null} = the only sheet); -1 when unknown. */
        int index(String maskedName) {
            if (maskedName == null) {
                return sheets.size() == 1 ? indexes.getFirst() : -1;
            }
            for (int i = 0; i < sheets.size(); i++) {
                if (sheets.get(i).name().equals(maskedName)) {
                    return indexes.get(i);
                }
            }
            return -1;
        }
    }

    Masked mask(RosterWorkbook workbook) {
        pseudonyms = 0;
        List<MaskedSheet> sheets = new ArrayList<>();
        List<Integer> indexes = new ArrayList<>();
        for (int i = 0; i < workbook.sheets().size() && sheets.size() < MAX_SHEETS; i++) {
            RosterWorkbook.Sheet sheet = workbook.sheets().get(i);
            if (!sheet.hasData()) {
                continue;
            }
            sheets.add(new MaskedSheet(sheetName(sheet.name(), sheets.size() + 1), rows(sheet)));
            indexes.add(i);
        }
        return new Masked(List.copyOf(sheets), List.copyOf(indexes));
    }

    private List<List<String>> rows(RosterWorkbook.Sheet sheet) {
        int count = Math.min(sheet.rows().size(), MAX_ROWS);
        int width = 0;
        for (int r = 0; r < count; r++) {
            width = Math.max(width, sheet.rows().get(r).size());
        }
        width = Math.min(width, MAX_COLUMNS);
        List<List<String>> rows = new ArrayList<>(count);
        for (int r = 1; r <= count; r++) {
            rows.add(row(sheet, r, width));
        }
        return rows;
    }

    private List<String> row(RosterWorkbook.Sheet sheet, int r, int width) {
        // рядок заголовка: щонайменше половина заповнених клітинок — відомі назви стовпців і жодна не схожа на ім'я
        int titles = 0;
        int filled = 0;
        boolean name = false;
        for (int c = 0; c < width; c++) {
            String cell = sheet.cell(r, c);
            if (cell.isEmpty()) {
                continue;
            }
            filled++;
            if (RosterText.header(cell) != null) {
                titles++;
            }
            name |= RosterText.nameWords(cell) > 0;
        }
        boolean headerRow = titles > 0 && titles * 2 >= filled && !name;
        List<String> out = new ArrayList<>(width);
        boolean named = false;
        for (int c = 0; c < width; c++) {
            String cell = sheet.cell(r, c);
            String masked = cell(cell);
            if (masked == null) {
                if (headerRow) {
                    masked = TEXT;
                } else if (named) {
                    masked = NAME;
                } else {
                    masked = "[S" + (++pseudonyms) + "]";
                    named = true;
                }
            }
            out.add(masked);
        }
        return out;
    }

    /** The masked cell; {@code null} for a name-like cell (the row decides between a pseudonym and {@code [NAME]}). */
    String cell(String cell) {
        if (cell.isEmpty()) {
            return "";
        }
        if (RosterText.isEmail(cell)) {
            return EMAIL;
        }
        if (RosterText.isPhone(cell)) {
            return PHONE;
        }
        if (RosterText.isDate(cell)) {
            return DATE;
        }
        if (DIGITS.matcher(cell).matches()) {
            if (cell.length() <= 3) {
                return cell;
            }
            return cell.length() <= 12 ? RECORD_BOOK : NUMBER;
        }
        if (codes.isCode(cell)) {
            return cell;
        }
        if (RosterText.isInitials(cell)) {
            return NAME;
        }
        if (RosterText.nameWords(cell) > 0) {
            return null;
        }
        if (RosterText.isRecordBook(cell)) {
            return RECORD_BOOK;
        }
        if (RosterText.safeWords(cell, codes) && RosterText.tokens(cell).stream().noneMatch(roster::contains)) {
            return DOTTED.matcher(cell).replaceAll("");
        }
        return TEXT;
    }

    private String sheetName(String name, int position) {
        boolean plain = PLAIN_SHEET.matcher(name).matches() || codes.isCode(name)
                || RosterText.safeWords(name, codes) && RosterText.tokens(name).stream().noneMatch(roster::contains);
        return plain ? DOTTED.matcher(name).replaceAll("") : "[SHEET" + position + "]";
    }
}
