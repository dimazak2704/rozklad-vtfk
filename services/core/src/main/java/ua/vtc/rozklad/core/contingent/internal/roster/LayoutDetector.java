package ua.vtc.rozklad.core.contingent.internal.roster;

import java.util.ArrayList;
import java.util.EnumSet;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import ua.vtc.rozklad.core.contingent.RosterLayoutAdvisor.NameOrder;
import ua.vtc.rozklad.core.contingent.internal.StudentTsv;

/**
 * The rules path of the import: finds the list in a workbook from header titles and cell values, with a confidence.
 * <ol>
 *   <li>Header: among the first {@value #SCAN_ROWS} rows, the one with most recognised titles that names the
 *       student ({@link RosterText#header}).</li>
 *   <li>Columns: the header's role, checked against the values (a «Форма навчання» without funding words is a
 *       note); a column without a known title gets a role from its values (e-mails, phones, dates, group codes,
 *       funding words, full names, single name words, running numbers, subgroups, record books). Single name words
 *       become surname, first name and patronymic (by the ending) in column order.</li>
 *   <li>Rows: the first and the last row whose name cell looks like a name.</li>
 *   <li>Confidence: 0.5 with a header naming the student (0.3 without), + 0.4 × the share of student rows among
 *       the filled rows of the list, + 0.1 when every filled column got a role; halved with fewer than two
 *       students; 0 without a name column.</li>
 * </ol>
 * Every sheet is tried; the most confident one wins, others that look like lists give a warning.
 */
final class LayoutDetector {

    static final int SCAN_ROWS = 30;
    /** Below this the import asks the AI (when it is on). */
    static final double AI_THRESHOLD = 0.75;
    private static final double SHARE = 0.6;

    private LayoutDetector() {
    }

    /** Per-column confidence of the rules: a title the values confirm, values alone, a guessed name part. */
    static final double HEADER_SURE = 0.95;
    static final double HEADER_CORRECTED = 0.6;
    static final double VALUES = 0.8;
    static final double NAME_PART = 0.7;

    /**
     * The rules' result: the layout, how sure they are (overall and per column index; a filled column without a
     * role is 0, an empty one 1) and warnings.
     */
    record Detection(RosterLayout layout, double confidence, Map<Integer, Double> columns, List<String> warnings) {

        Detection {
            columns = Map.copyOf(columns);
            warnings = List.copyOf(warnings);
        }

        boolean confident() {
            return layout.hasName() && confidence >= AI_THRESHOLD;
        }
    }

    static Detection detect(RosterWorkbook workbook, GroupCodes codes) {
        List<Detection> guesses = new ArrayList<>();
        for (int i = 0; i < workbook.sheets().size(); i++) {
            guesses.add(analyze(workbook, i, codes));
        }
        int best = 0;
        while (best < guesses.size() - 1 && !workbook.sheets().get(best).hasData()) {
            best++;
        }
        for (int i = best + 1; i < guesses.size(); i++) {
            if (guesses.get(i).confidence() > guesses.get(best).confidence()) {
                best = i;
            }
        }
        Detection chosen = guesses.get(best);
        List<String> warnings = new ArrayList<>(chosen.warnings());
        for (int i = 0; i < guesses.size(); i++) {
            if (i != best && guesses.get(i).layout().hasName() && guesses.get(i).confidence() >= SHARE) {
                warnings.add("Аркуш «%s» теж схожий на список групи; взято аркуш «%s». Інший аркуш можна обрати вручну."
                        .formatted(workbook.sheets().get(i).name(), workbook.sheets().get(best).name()));
            }
        }
        return new Detection(chosen.layout(), chosen.confidence(), chosen.columns(), warnings);
    }

    /** The rules on one sheet. */
    static Detection analyze(RosterWorkbook workbook, int sheetIndex, GroupCodes codes) {
        RosterWorkbook.Sheet sheet = workbook.sheets().get(sheetIndex);
        Integer headerRow = headerRow(sheet);
        int from = headerRow == null ? 1 : headerRow + 1;
        int width = Math.min(sheet.width(), RosterWorkbookReader.MAX_COLUMNS);
        Map<Integer, ColumnRole> roles = new HashMap<>();
        Map<Integer, Stats> stats = new HashMap<>();
        Map<Integer, Double> sure = new HashMap<>();
        NameOrder order = null;
        int unknown = 0;
        for (int c = 0; c < width; c++) {
            Stats column = Stats.of(sheet, c, from, codes);
            stats.put(c, column);
            RosterText.HeaderHint hint = headerRow == null ? null : RosterText.header(sheet.cell(headerRow, c));
            ColumnRole role = hint == null ? column.role() : checked(hint.role(), column);
            if (hint != null && hint.order() != null && role == ColumnRole.FULL_NAME) {
                order = hint.order();
            }
            if (hint == null && role == ColumnRole.IGNORE && column.filled > 0) {
                unknown++;
            }
            sure.put(c, hint != null ? (role == hint.role() ? HEADER_SURE : HEADER_CORRECTED)
                    : role == null ? NAME_PART
                    : role != ColumnRole.IGNORE ? VALUES
                    : column.filled > 0 ? 0.0 : 1.0);
            roles.put(c, role);
        }
        resolveNameParts(roles, stats);
        dropDuplicates(roles, sure);
        boolean full = roles.containsValue(ColumnRole.FULL_NAME);
        if (full && order == null) {
            order = valueOrder(sheet, roles, from);
        }
        RosterLayout draft = new RosterLayout(sheetIndex, headerRow, from, null, roles,
                full ? order : NameOrder.UNKNOWN);
        if (!draft.hasName()) {
            return new Detection(draft, 0, sure, List.of());
        }
        int first = -1;
        int last = -1;
        int students = 0;
        for (int r = from; r <= sheet.rows().size(); r++) {
            if (RosterExtractor.isStudentRow(sheet, r, draft)) {
                first = first < 0 ? r : first;
                last = r;
                students++;
            }
        }
        if (first < 0) {
            return new Detection(draft, 0, sure, List.of("Не знайдено жодного рядка, схожого на студента."));
        }
        int filled = 0;
        for (int r = first; r <= last; r++) {
            if (!sheet.blank(r) && !isSectionRow(sheet, r, headerRow, codes, draft)) {
                filled++;
            }
        }
        double confidence = (headerRow != null ? 0.5 : 0.3) + 0.4 * students / Math.max(1, filled)
                + (unknown == 0 ? 0.1 : 0);
        if (students < 2) {
            confidence /= 2;
        }
        RosterLayout layout = new RosterLayout(sheetIndex, headerRow, first, last, roles, draft.nameOrder());
        return new Detection(layout, Math.min(1, Math.round(confidence * 100) / 100.0), sure, List.of());
    }

    /** A row between students that is not one: a group title («Група 4КІ2») or the header repeated. */
    static boolean isSectionRow(RosterWorkbook.Sheet sheet, int row, Integer headerRow, GroupCodes codes,
                                RosterLayout layout) {
        if (RosterExtractor.isStudentRow(sheet, row, layout)) {
            return false;
        }
        List<String> cells = sheet.rows().get(row - 1);
        if (headerRow != null && cells.equals(sheet.rows().get(headerRow - 1))) {
            return true;
        }
        if (cells.stream().filter(cell -> !cell.isEmpty()).allMatch(cell -> RosterText.header(cell) != null)) {
            return true;
        }
        return cells.stream().anyMatch(cell -> codes.mentioned(cell).isPresent());
    }

    private static Integer headerRow(RosterWorkbook.Sheet sheet) {
        Integer best = null;
        int bestScore = 0;
        int scan = Math.min(sheet.rows().size(), SCAN_ROWS);
        for (int r = 1; r <= scan; r++) {
            int recognized = 0;
            int filled = 0;
            boolean name = false;
            for (String cell : sheet.rows().get(r - 1)) {
                if (cell.isEmpty()) {
                    continue;
                }
                filled++;
                RosterText.HeaderHint hint = RosterText.header(cell);
                if (hint != null) {
                    recognized++;
                    name |= hint.role() == ColumnRole.FULL_NAME || hint.role() == ColumnRole.LAST_NAME;
                }
            }
            if (name && recognized * 2 >= filled && recognized > bestScore) {
                best = r;
                bestScore = recognized;
            }
        }
        return best;
    }

    /** The header's role unless the values clearly say otherwise. */
    private static ColumnRole checked(ColumnRole header, Stats column) {
        if (header == ColumnRole.FUNDING && column.filled > 0 && column.share(column.funding) < 0.5) {
            return ColumnRole.NOTE;
        }
        if (header == ColumnRole.FULL_NAME && column.filled > 0 && column.share(column.full) < 0.3
                && column.share(column.part) >= SHARE) {
            return ColumnRole.LAST_NAME;
        }
        return header;
    }

    /** Single name words without titles → surname, first name, patronymic; with a full-name column → ignored. */
    private static void resolveNameParts(Map<Integer, ColumnRole> roles, Map<Integer, Stats> stats) {
        List<Integer> parts = roles.entrySet().stream().filter(entry -> entry.getValue() == null)
                .map(Map.Entry::getKey).sorted().toList();
        boolean full = roles.containsValue(ColumnRole.FULL_NAME);
        Set<ColumnRole> taken = EnumSet.noneOf(ColumnRole.class);
        roles.values().stream().filter(role -> role != null && role.namePart()).forEach(taken::add);
        for (Integer column : parts) {
            ColumnRole role = ColumnRole.IGNORE;
            if (!full) {
                Stats values = stats.get(column);
                if (values.share(values.patronymic) >= SHARE && !taken.contains(ColumnRole.MIDDLE_NAME)) {
                    role = ColumnRole.MIDDLE_NAME;
                } else if (!taken.contains(ColumnRole.LAST_NAME)) {
                    role = ColumnRole.LAST_NAME;
                } else if (!taken.contains(ColumnRole.FIRST_NAME)) {
                    role = ColumnRole.FIRST_NAME;
                } else if (!taken.contains(ColumnRole.MIDDLE_NAME)) {
                    role = ColumnRole.MIDDLE_NAME;
                }
            }
            taken.add(role);
            roles.put(column, role);
        }
    }

    private static void dropDuplicates(Map<Integer, ColumnRole> roles, Map<Integer, Double> sure) {
        Set<ColumnRole> seen = new HashSet<>();
        roles.keySet().stream().sorted().forEach(column -> {
            ColumnRole role = roles.get(column);
            if (role.unique() && !seen.add(role)) {
                roles.put(column, ColumnRole.IGNORE);
                sure.put(column, 0.0);
            }
        });
    }

    /** From three-word names: the patronymic second means «Ім'я По батькові Прізвище». */
    private static NameOrder valueOrder(RosterWorkbook.Sheet sheet, Map<Integer, ColumnRole> roles, int from) {
        int column = roles.entrySet().stream().filter(entry -> entry.getValue() == ColumnRole.FULL_NAME)
                .map(Map.Entry::getKey).findFirst().orElseThrow();
        int middleSecond = 0;
        int middleThird = 0;
        int firstLast = 0;
        for (int r = from; r <= sheet.rows().size(); r++) {
            List<String> words = RosterText.words(sheet.cell(r, column));
            if (RosterText.nameWords(sheet.cell(r, column)) < 2) {
                continue;
            }
            if (words.size() == 3 && RosterText.isPatronymic(words.get(1))) {
                middleSecond++;
            } else if (words.size() == 3 && RosterText.isPatronymic(words.get(2))) {
                middleThird++;
            } else if (words.size() == 2 && isUpper(words.get(1)) && !isUpper(words.get(0))) {
                // «Іван ПЕТРЕНКО»: прізвище великими літерами стоїть другим
                firstLast++;
            }
        }
        if (middleSecond > middleThird) {
            return NameOrder.FIRST_MIDDLE_LAST;
        }
        return firstLast > 0 && middleThird == 0 ? NameOrder.FIRST_LAST : NameOrder.LAST_FIRST_MIDDLE;
    }

    private static boolean isUpper(String word) {
        return !RosterText.fixCase(word).equals(word);
    }

    /** Value statistics of one column below the header. */
    private static final class Stats {
        int filled;
        int full;
        int part;
        int patronymic;
        int email;
        int phone;
        int date;
        int small;
        int sequential;
        int funding;
        int group;
        int record;
        final Set<Integer> smallValues = new HashSet<>();

        static Stats of(RosterWorkbook.Sheet sheet, int column, int from, GroupCodes codes) {
            Stats stats = new Stats();
            Integer previous = null;
            for (int r = from; r <= sheet.rows().size(); r++) {
                String cell = sheet.cell(r, column);
                if (cell.isEmpty()) {
                    continue;
                }
                stats.filled++;
                int words = RosterText.nameWords(cell);
                if (words >= 2) {
                    stats.full++;
                } else if (words == 1) {
                    stats.part++;
                    if (RosterText.isPatronymic(cell)) {
                        stats.patronymic++;
                    }
                }
                if (RosterText.isEmail(cell)) {
                    stats.email++;
                } else if (RosterText.isPhone(cell)) {
                    stats.phone++;
                } else if (RosterText.isDate(cell)) {
                    stats.date++;
                } else if (codes.isCode(cell)) {
                    stats.group++;
                } else if (StudentTsv.funding(cell).isPresent()) {
                    stats.funding++;
                } else if (RosterText.isSmallNumber(cell)) {
                    stats.small++;
                    Integer value = RosterText.smallNumber(cell);
                    stats.smallValues.add(value);
                    if (previous != null && value == previous + 1) {
                        stats.sequential++;
                    }
                    previous = value;
                } else if (RosterText.isRecordBook(cell)) {
                    stats.record++;
                }
            }
            return stats;
        }

        double share(int count) {
            return filled == 0 ? 0 : (double) count / filled;
        }

        /** The role the values suggest; {@code null} = a single name word (resolved later). */
        ColumnRole role() {
            if (filled == 0) {
                return ColumnRole.IGNORE;
            }
            if (share(email) >= SHARE) {
                return ColumnRole.EMAIL;
            }
            if (share(phone) >= SHARE) {
                return ColumnRole.PHONE;
            }
            if (share(date) >= SHARE) {
                return ColumnRole.BIRTH_DATE;
            }
            if (share(group) >= SHARE) {
                return ColumnRole.GROUP;
            }
            if (share(funding) >= SHARE) {
                return ColumnRole.FUNDING;
            }
            if (share(full) >= SHARE) {
                return ColumnRole.FULL_NAME;
            }
            if (share(part) >= SHARE) {
                return null;
            }
            if (share(small) >= 0.8) {
                if (small > 2 && sequential >= (small - 1) * 0.8) {
                    return ColumnRole.ROW_NUMBER;
                }
                boolean subgroups = smallValues.stream().allMatch(value -> value >= 1 && value <= 9)
                        && smallValues.size() <= 4;
                return subgroups ? ColumnRole.SUBGROUP : ColumnRole.IGNORE;
            }
            if (share(record) >= SHARE) {
                return ColumnRole.RECORD_BOOK;
            }
            return ColumnRole.IGNORE;
        }
    }
}
