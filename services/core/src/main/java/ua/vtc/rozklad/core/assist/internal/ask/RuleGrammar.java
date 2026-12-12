package ua.vtc.rozklad.core.assist.internal.ask;

import java.math.BigDecimal;
import java.text.Normalizer;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Optional;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import ua.vtc.rozklad.core.assist.internal.masking.PseudonymMap;
import ua.vtc.rozklad.core.calendar.SemesterInfo;
import ua.vtc.rozklad.core.catalog.GroupCodes;

/**
 * The rules path of a question (A-02, «rule grammar first»): deterministic patterns over the masked Ukrainian text
 * that find the metric, a group code, the student pseudonym, the period, a threshold with its comparator, the row
 * grouping, the order and a row limit. What it cannot tell is left {@code null}; the service then asks the LLM (when
 * allowed) or the user. Pure: no database, no clock (today comes in).
 *
 * <p>The text is masked before it gets here ({@code [S1]} for a student of the caller's roster, {@code [NAME]} for a
 * name that fits several, {@code [PERSON]} / {@code [INITIALS]} for someone outside it), so names never reach the
 * patterns or the LLM. Group codes are not personal and are read from the raw text by {@link #groupCodes}.
 */
final class RuleGrammar {

    private static final Locale UK = Locale.forLanguageTag("uk");
    private static final String B = "(?<![\\p{L}\\d])";
    private static final String E = "(?![\\p{L}\\d])";

    /** A group code as people type it: «4КІ1», «4ki1», «4-КІ-1», «4 КІ 1». */
    private static final Pattern GROUP_CODE = Pattern.compile(
            "(?<![\\p{L}\\d\\[])(\\d)(\\s?-?\\s?)(\\p{L}{1,3})(?:\\s?-?\\s?(\\d))?(?![\\p{L}\\d])");
    /** Words after a number that are units, never specialty letters («2 год», «3 бали», «5 пар»). */
    private static final Set<String> NOT_SPECIALTY = Set.of("год", "бал", "пар", "дн", "дні", "дня", "тиж", "міс",
            "раз", "кп", "шт", "за", "по", "до", "з", "із", "від", "і", "й", "та", "у", "в", "на", "нб", "н");

    private static final Pattern DEBTS = Pattern.compile(B + "(?:борг|заборгов|академборг|академзаборг|перездач)");
    private static final Pattern RATING = Pattern.compile(B + "(?:рейтинг|стипенді)");
    private static final Pattern SCHEDULE = Pattern.compile(
            B + "(?:розклад|замін[аиуі]|яка\\s+пара|які\\s+пари|коли\\s+пар)");

    private static final Pattern NOT_CERTIFIED = Pattern.compile(
            "(?<![\\p{L}])(?:н/а|неатест|не\\s+атест|«на»|\"на\")");
    private static final Pattern UNSATISFACTORY = Pattern.compile(
            B + "(?:двійк|двійок|двоєк|двоїк|незадовільн|незадов)");
    private static final Pattern UNEXCUSED = Pattern.compile(
            B + "(?:без\\s+поважн|неповажн|без\\s+довідк|без\\s+причин)");
    private static final Pattern ABSENCE = Pattern.compile(
            B + "(?:пропуск|пропуст|пропущ|прогул|відсутн|відвідув|не\\s+був|не\\s+було|не\\s+ходи"
                    + "|енк(?:и|а|ів)" + E + "|"
                    + "нб" + E + "|н/б|н-к|годин|год" + E + ")");
    private static final Pattern GRADE = Pattern.compile(
            B + "(?:середн|оцінк|оцінок|оцінц|бал" + E + "|бали|балів|бала|балом|успішн|успіш)");

    private static final Pattern BY_DISCIPLINE = Pattern.compile(
            B + "(?:(?:по|за)\\s+(?:дисциплін|предмет)|з\\s+кожно\\p{L}*\\s+(?:дисциплін|предмет)"
                    + "|у\\s+розрізі\\s+(?:дисциплін|предмет))");
    private static final Pattern BY_STUDENT = Pattern.compile(
            B + "(?:по\\s+студент|кожно\\p{L}*\\s+студент|по\\s+кожному)");
    private static final Pattern WHOLE_GROUP = Pattern.compile(
            B + "(?:загалом|разом|всього|усього|сумарно|у\\s+сумі|в\\s+цілому|по\\s+групі)" + E);
    private static final Pattern MY_GROUP = Pattern.compile(
            B + "(?:мо(?:я|єї|ю|їй)\\s+груп|моїх\\s+студент|мо(?:єму|їм)\\s+класі)");
    private static final Pattern WHO = Pattern.compile("^\\s*(?:хто|у\\s+кого|в\\s+кого|кого|які\\s+студент|"
            + "котрі|кому|кого\\s+не)" + E);

    private static final Pattern ASCENDING = Pattern.compile(B + "(?:найменш|найнижч|найслабш|найрідш)");
    private static final Pattern DESCENDING = Pattern.compile(B + "(?:найбільш|найвищ|найчастіш)");
    private static final Pattern BEST = Pattern.compile(B + "найкращ");
    private static final Pattern WORST = Pattern.compile(B + "найгірш");

    private static final Pattern LIMIT = Pattern.compile(
            B + "(?:топ[\\s-]*(\\d{1,3})?|перш(?:і|их)\\s+(\\d{1,3})|(\\d{1,3})\\s+(?:студент|прогульник|учн|осіб"
                    + "|особ|найкращ|найгірш|найбільш|найменш)\\p{L}*)" + E);
    private static final Pattern THRESHOLD = Pattern.compile(
            "(?<![\\p{L}])(не\\s+менше|не\\s+менш|щонайменше|принаймні|понад|більше|більш|вище|не\\s+більше"
                    + "|не\\s+більш|щонайбільше|менше|менш|нижче|рівно|від|>=|<=|≥|≤|>|<|=)"
                    + "\\s*(?:ніж|за|як)?\\s*(\\d{1,5}(?:[.,]\\d{1,2})?)(?![\\d.,]*\\d)");
    private static final Pattern PLUS = Pattern.compile(B + "(\\d{1,5})\\s*\\+");
    private static final Pattern MASKED = Pattern.compile("\\[[a-z_]+\\d*]");
    private static final Pattern PLACEHOLDER_NAME = Pattern.compile("\\[NAME]");
    private static final Pattern PLACEHOLDER_OUTSIDER = Pattern.compile("\\[(?:PERSON|INITIALS)]");

    private RuleGrammar() {
    }

    /** Topics the platform answers elsewhere (or later): the question gets a pointer, not a query. */
    enum Topic { DEBTS, RATING, SCHEDULE }

    /**
     * What the rules found.
     *
     * @param metricConflict the question asks about absences and grades at once
     * @param students       pseudonyms in order of appearance
     * @param nameAmbiguous  a name fits several students of the roster ({@code [NAME]})
     * @param outsider       a person outside the roster ({@code [PERSON]}, {@code [INITIALS]})
     * @param wholeSemester  the period was «за семестр»
     * @param who            the question asks «хто…» / «у кого…» (list only those that have something)
     * @param best           «найкращі», resolved against the metric later
     * @param worst          «найгірші», resolved against the metric later
     * @param residual       normalized text without the parts read (for discipline names)
     */
    record Parsed(QueryMetric metric, Topic topic, boolean metricConflict, List<String> students,
                  boolean nameAmbiguous, boolean outsider, boolean myGroup, QueryDsl.Period period,
                  boolean wholeSemester, QueryComparator comparator, BigDecimal threshold, QueryGroupBy groupBy,
                  QueryOrder order, Integer limit, boolean who, boolean best, boolean worst, String residual) {

        Parsed {
            students = List.copyOf(students);
        }
    }

    /** Canonical group codes in the raw question, in order («4 кі 1» needs capitals, «4кі1» does not). */
    static List<String> groupCodes(String raw) {
        if (raw == null) {
            return List.of();
        }
        Set<String> codes = new LinkedHashSet<>();
        groupCodeMatches(Normalizer.normalize(raw, Normalizer.Form.NFC)).forEach(match -> codes.add(match.code()));
        return List.copyOf(codes);
    }

    private record CodeMatch(String code, int start, int end) {
    }

    private static List<CodeMatch> groupCodeMatches(String text) {
        List<CodeMatch> found = new ArrayList<>();
        Matcher matcher = GROUP_CODE.matcher(text);
        int from = 0;
        while (from < text.length() && matcher.find(from)) {
            String letters = matcher.group(3);
            boolean spaced = matcher.group(2).contains(" ");
            String number = matcher.group(4) == null ? "" : matcher.group(4);
            Optional<String> code = NOT_SPECIALTY.contains(letters.toLowerCase(UK))
                    // «з 1 по 15» — не група; група з пробілами пишеться великими: «4 КІ 1»
                    || spaced && !letters.equals(letters.toUpperCase(UK))
                    ? Optional.empty() : GroupCodes.canonical(matcher.group(1) + letters + number);
            if (code.isPresent()) {
                found.add(new CodeMatch(code.get(), matcher.start(), matcher.end()));
                from = matcher.end();
            } else {
                // відкинутий збіг міг «з'їсти» цифру справжнього коду: «нижче 3 у 4КІ1»
                from = matcher.start() + 1;
            }
        }
        return found;
    }

    static Parsed parse(String masked, LocalDate today, SemesterInfo semester) {
        List<String> students = new ArrayList<>();
        Matcher tokens = PseudonymMap.TOKEN.matcher(masked);
        while (tokens.find()) {
            if (!students.contains(tokens.group())) {
                students.add(tokens.group());
            }
        }
        boolean nameAmbiguous = PLACEHOLDER_NAME.matcher(masked).find();
        boolean outsider = PLACEHOLDER_OUTSIDER.matcher(masked).find();
        String prepared = Normalizer.normalize(masked, Normalizer.Form.NFC).replaceAll("\\s+", " ");
        StringBuilder text = new StringBuilder(normalize(prepared));

        // спочатку коди груп і дати: їхні цифри не мають стати порогом чи кількістю рядків
        groupCodeMatches(prepared).forEach(match -> blank(text, match.start(), match.end()));
        Optional<PeriodParser.Found> period = PeriodParser.parse(text.toString(), today, semester);
        period.ifPresent(found -> blank(text, found.start(), found.end()));
        blankAll(text, MASKED);

        String full = text.toString();
        Topic topic = DEBTS.matcher(full).find() ? Topic.DEBTS
                : RATING.matcher(full).find() ? Topic.RATING
                : SCHEDULE.matcher(full).find() ? Topic.SCHEDULE : null;
        QueryMetric metric = null;
        boolean conflict = false;
        boolean absence = ABSENCE.matcher(full).find();
        boolean grade = GRADE.matcher(full).find();
        if (NOT_CERTIFIED.matcher(full).find()) {
            metric = QueryMetric.NOT_CERTIFIED_COUNT;
        } else if (UNSATISFACTORY.matcher(full).find()) {
            metric = QueryMetric.UNSATISFACTORY_COUNT;
        } else if (absence && grade) {
            conflict = true;
        } else if (absence) {
            metric = UNEXCUSED.matcher(full).find() ? QueryMetric.UNEXCUSED_HOURS : QueryMetric.ABSENCE_HOURS;
        } else if (grade) {
            metric = QueryMetric.AVERAGE_GRADE;
        }

        Integer limit = null;
        Matcher limitMatch = LIMIT.matcher(full);
        if (limitMatch.find()) {
            String digits = firstNonNull(limitMatch.group(1), limitMatch.group(2), limitMatch.group(3));
            limit = digits == null ? 10 : Math.clamp(Integer.parseInt(digits), 1, QueryDsl.MAX_LIMIT);
            blank(text, limitMatch.start(), limitMatch.end());
        }

        QueryComparator comparator = null;
        BigDecimal threshold = null;
        Matcher thresholdMatch = THRESHOLD.matcher(text);
        if (thresholdMatch.find()) {
            comparator = comparator(thresholdMatch.group(1));
            threshold = new BigDecimal(thresholdMatch.group(2).replace(',', '.'));
            blank(text, thresholdMatch.start(), thresholdMatch.end());
        } else {
            Matcher plus = PLUS.matcher(text);
            if (plus.find()) {
                comparator = QueryComparator.GTE;
                threshold = new BigDecimal(plus.group(1));
                blank(text, plus.start(), plus.end());
            }
        }

        QueryGroupBy groupBy = BY_DISCIPLINE.matcher(full).find() ? QueryGroupBy.DISCIPLINE
                : BY_STUDENT.matcher(full).find() ? QueryGroupBy.STUDENT
                : WHOLE_GROUP.matcher(full).find() ? QueryGroupBy.GROUP : null;
        QueryOrder order = ASCENDING.matcher(full).find() ? QueryOrder.ASC
                : DESCENDING.matcher(full).find() ? QueryOrder.DESC : null;

        return new Parsed(metric, topic, conflict, students, nameAmbiguous, outsider, MY_GROUP.matcher(full).find(),
                period.map(PeriodParser.Found::period).orElse(null),
                period.map(PeriodParser.Found::wholeSemester).orElse(false), comparator, threshold, groupBy, order,
                limit, WHO.matcher(full).find(), BEST.matcher(full).find(), WORST.matcher(full).find(),
                text.toString().replaceAll("\\s+", " ").strip());
    }

    /**
     * Lower case with one kind of apostrophe and dash, character for character (offsets into the NFC text with
     * collapsed spaces stay valid).
     */
    static String normalize(String text) {
        StringBuilder out = new StringBuilder(text.length());
        for (int i = 0; i < text.length(); i++) {
            char ch = text.charAt(i);
            char lower = Character.toLowerCase(ch);
            out.append(switch (lower) {
                case '’', 'ʼ', '`' -> '\'';
                case '—', '–' -> '-';
                case 'ё' -> 'е';
                case 'ы' -> 'и';
                default -> lower;
            });
        }
        return out.toString();
    }

    private static QueryComparator comparator(String word) {
        String compact = word.replaceAll("\\s+", " ");
        return switch (compact) {
            case "не менше", "не менш", "щонайменше", "принаймні", "від", ">=", "≥" -> QueryComparator.GTE;
            case "не більше", "не більш", "щонайбільше", "<=", "≤" -> QueryComparator.LTE;
            case "менше", "менш", "нижче", "<" -> QueryComparator.LT;
            case "рівно", "=" -> QueryComparator.EQ;
            default -> QueryComparator.GT;
        };
    }

    private static String firstNonNull(String... values) {
        for (String value : values) {
            if (value != null) {
                return value;
            }
        }
        return null;
    }

    /** Spaces over {@code [start, end)}: offsets of later matches stay valid. */
    private static void blank(StringBuilder text, int start, int end) {
        for (int i = start; i < end; i++) {
            text.setCharAt(i, ' ');
        }
    }

    private static void blankAll(StringBuilder text, Pattern pattern) {
        Matcher matcher = pattern.matcher(text);
        List<int[]> spans = new ArrayList<>();
        while (matcher.find()) {
            spans.add(new int[] {matcher.start(), matcher.end()});
        }
        spans.forEach(span -> blank(text, span[0], span[1]));
    }
}
