package ua.vtc.rozklad.core.assist.internal.ask;

import java.time.DateTimeException;
import java.time.DayOfWeek;
import java.time.LocalDate;
import java.time.YearMonth;
import java.time.temporal.TemporalAdjusters;
import java.util.List;
import java.util.Optional;
import java.util.function.Function;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import ua.vtc.rozklad.core.calendar.SemesterInfo;

/**
 * Dates of a question in everyday Ukrainian, counted from today: «сьогодні», «вчора», «цього тижня», «минулого
 * місяця», «за жовтень», «у вересні–жовтні», «з 1 жовтня», «з 5.10 по 16.10», «за останні 10 днів», «за семестр».
 * A month or a day without a year belongs to the academic year of today (September–December to the autumn's year,
 * January–August to the next one), as the {@code NL_QUERY} prompt says. Works on the normalized lower-case text of
 * {@link RuleGrammar}; the first expression found wins and its span is reported so the grammar can blank it out
 * (a «з 1 по 15» must not become a threshold or a group code).
 */
final class PeriodParser {

    /** Every month word form → month number, longest forms first so «листопада» wins over «листопад». */
    private static final List<MonthForm> MONTHS = List.of(
            new MonthForm("верес(?:ень|ня|ні|ню)", 9), new MonthForm("жовт(?:ень|ня|ні|ню)", 10),
            new MonthForm("листопад(?:а|і|у)?", 11), new MonthForm("груд(?:ень|ня|ні|ню)", 12),
            new MonthForm("січ(?:ень|ня|ні|ню)", 1), new MonthForm("лют(?:ий|ого|ому)", 2),
            new MonthForm("берез(?:ень|ня|ні|ню)", 3), new MonthForm("квіт(?:ень|ня|ні|ню)", 4),
            new MonthForm("трав(?:ень|ня|ні|ню)", 5), new MonthForm("черв(?:ень|ня|ні|ню)", 6),
            new MonthForm("лип(?:ень|ня|ні|ню)", 7), new MonthForm("серп(?:ень|ня|ні|ню)", 8));

    private static final String MONTH = "(" + String.join("|", MONTHS.stream().map(MonthForm::regex).toList()) + ")";
    private static final String B = "(?<![\\p{L}\\d])";
    private static final String E = "(?![\\p{L}\\d])";
    private static final String DASH = "\\s*(?:-|–|—|по|до)\\s*";
    private static final String NUMERIC = "(\\d{1,2})\\.(\\d{1,2})(?:\\.(\\d{4}|\\d{2}))?";

    private static final Pattern NUMERIC_RANGE = Pattern.compile(
            B + "(?:(?:з|із|від)\\s+)?" + NUMERIC + DASH + NUMERIC + E);
    private static final Pattern DAY_MONTH_RANGE = Pattern.compile(
            B + "(?:з|із|від)\\s+(\\d{1,2})(?:\\s+" + MONTH + ")?\\s+(?:по|до)\\s+(\\d{1,2})\\s+" + MONTH + E);
    private static final Pattern MONTH_RANGE = Pattern.compile(
            B + "(?:(?:з|із|від|за|у|в)\\s+)?" + MONTH + "\\s*(?:-|–|—|по|до|і|й|та)\\s*" + MONTH + E);
    private static final Pattern SINCE = Pattern.compile(
            B + "(?:починаючи\\s+)?(?:з|із|від)\\s+(?:(\\d{1,2})\\s+" + MONTH + "|" + NUMERIC + ")" + E);
    private static final Pattern DAY_MONTH = Pattern.compile(B + "(?:за\\s+|на\\s+)?(\\d{1,2})\\s+" + MONTH + E);
    /** «за 5.10» or a full «05.10.2026»: a bare «3.5» is a threshold, not a date. */
    private static final Pattern NUMERIC_DAY = Pattern.compile(B + "(?:за|на)\\s+" + NUMERIC + E);
    private static final Pattern FULL_DATE = Pattern.compile(B + "(\\d{1,2})\\.(\\d{1,2})\\.(\\d{4})" + E);
    private static final Pattern LAST_DAYS = Pattern.compile(
            B + "(?:за\\s+)?(?:останні|останніх|минулі)\\s+(\\d{1,3})\\s+(?:дн|день|днів|дні)\\p{L}*" + E);
    private static final Pattern DAY_BEFORE = Pattern.compile(B + "позавчора" + E);
    private static final Pattern YESTERDAY = Pattern.compile(B + "(?:вчора|учора)" + E);
    private static final Pattern TODAY = Pattern.compile(B + "(?:сьогодні|сьогоднішн\\p{L}*)" + E);
    private static final Pattern LAST_WEEK = Pattern.compile(
            B + "(?:(?:за|на)\\s+)?(?:минул(?:ого|ий|ому)|попередн(?:ього|ій|ьому))\\s+тиж(?:ня|день|ні)" + E);
    private static final Pattern THIS_WEEK = Pattern.compile(
            B + "(?:(?:за|на)\\s+)?(?:цього|цей|цьому|поточн(?:ого|ий|ому))\\s+тиж(?:ня|день|ні)"
                    + E + "|" + B + "за\\s+тиждень" + E);
    private static final Pattern LAST_SEVEN = Pattern.compile(B + "(?:за\\s+)?останній\\s+тиждень" + E);
    private static final Pattern LAST_MONTH = Pattern.compile(
            B + "(?:(?:за|у|в)\\s+)?(?:минул(?:ого|ий|ому)|попередн(?:ього|ій|ьому))\\s+місяц(?:я|ь|і)" + E);
    private static final Pattern THIS_MONTH = Pattern.compile(
            B + "(?:(?:за|у|в)\\s+)?(?:цього|цей|цьому|поточн(?:ого|ий|ому))\\s+місяц(?:я|ь|і)"
                    + E + "|" + B + "за\\s+місяць" + E);
    private static final Pattern SEMESTER = Pattern.compile(
            B + "(?:за\\s+|у\\s+|в\\s+)?(?:(?:весь|цей|цього|цьому|поточн\\p{L}*)\\s+)?семестр\\p{L}*" + E);
    private static final Pattern ONE_MONTH = Pattern.compile(B + "(?:(?:за|у|в|протягом)\\s+)?" + MONTH + E);

    private PeriodParser() {
    }

    /** A period and where it stood in the text. */
    record Found(QueryDsl.Period period, int start, int end, boolean wholeSemester) {
    }

    static Optional<Found> parse(String text, LocalDate today, SemesterInfo semester) {
        List<Rule> rules = List.of(
                new Rule(NUMERIC_RANGE, m -> range(date(m, 1, today), date(m, 4, today))),
                new Rule(DAY_MONTH_RANGE, m -> {
                    int endMonth = month(m.group(4));
                    int startMonth = m.group(2) == null ? endMonth : month(m.group(2));
                    return range(day(Integer.parseInt(m.group(1)), startMonth, null, today),
                            day(Integer.parseInt(m.group(3)), endMonth, null, today));
                }),
                new Rule(MONTH_RANGE, m -> {
                    YearMonth first = yearMonth(month(m.group(1)), today);
                    YearMonth last = yearMonth(month(m.group(2)), today);
                    return range(first.atDay(1), last.atEndOfMonth());
                }),
                new Rule(SINCE, m -> {
                    LocalDate from = m.group(1) != null
                            ? day(Integer.parseInt(m.group(1)), month(m.group(2)), null, today)
                            : date(m, 3, today);
                    return range(from, today);
                }),
                new Rule(DAY_MONTH, m -> {
                    LocalDate day = day(Integer.parseInt(m.group(1)), month(m.group(2)), null, today);
                    return range(day, day);
                }),
                new Rule(NUMERIC_DAY, m -> {
                    LocalDate day = date(m, 1, today);
                    return range(day, day);
                }),
                new Rule(FULL_DATE, m -> {
                    LocalDate day = date(m, 1, today);
                    return range(day, day);
                }),
                new Rule(LAST_DAYS, m -> {
                    int days = Integer.parseInt(m.group(1));
                    return days < 1 ? null : range(today.minusDays(days - 1L), today);
                }),
                new Rule(DAY_BEFORE, m -> range(today.minusDays(2), today.minusDays(2))),
                new Rule(YESTERDAY, m -> range(today.minusDays(1), today.minusDays(1))),
                new Rule(TODAY, m -> range(today, today)),
                new Rule(LAST_WEEK, m -> {
                    LocalDate monday = today.with(TemporalAdjusters.previousOrSame(DayOfWeek.MONDAY)).minusWeeks(1);
                    return range(monday, monday.plusDays(6));
                }),
                new Rule(LAST_SEVEN, m -> range(today.minusDays(6), today)),
                new Rule(THIS_WEEK, m -> range(today.with(TemporalAdjusters.previousOrSame(DayOfWeek.MONDAY)), today)),
                new Rule(LAST_MONTH, m -> {
                    YearMonth previous = YearMonth.from(today).minusMonths(1);
                    return range(previous.atDay(1), previous.atEndOfMonth());
                }),
                new Rule(THIS_MONTH, m -> range(today.withDayOfMonth(1), today)),
                new Rule(ONE_MONTH, m -> {
                    YearMonth month = yearMonth(month(m.group(1)), today);
                    return range(month.atDay(1), month.atEndOfMonth());
                }));
        // невалідний вираз («31.02», «з 20.11 по 01.11») стирається, щоб коротше правило не прочитало його частину
        StringBuilder rest = new StringBuilder(text);
        for (Rule rule : rules) {
            Matcher matcher = rule.pattern().matcher(rest.toString());
            List<int[]> invalid = new java.util.ArrayList<>();
            while (matcher.find()) {
                QueryDsl.Period period;
                try {
                    period = rule.read().apply(matcher);
                } catch (DateTimeException | NumberFormatException notADate) {
                    period = null;
                }
                if (period != null) {
                    return Optional.of(new Found(period, matcher.start(), matcher.end(), false));
                }
                invalid.add(new int[] {matcher.start(), matcher.end()});
            }
            for (int[] span : invalid) {
                for (int i = span[0]; i < span[1]; i++) {
                    rest.setCharAt(i, ' ');
                }
            }
        }
        text = rest.toString();
        Matcher whole = SEMESTER.matcher(text);
        if (whole.find()) {
            LocalDate to = today.isAfter(semester.endsOn()) ? semester.endsOn() : today;
            return Optional.of(new Found(range(semester.startsOn(), to.isBefore(semester.startsOn())
                    ? semester.startsOn() : to), whole.start(), whole.end(), true));
        }
        return Optional.empty();
    }

    /** A month of the academic year of today. */
    static YearMonth yearMonth(int month, LocalDate today) {
        int autumnYear = today.getMonthValue() >= 9 ? today.getYear() : today.getYear() - 1;
        return YearMonth.of(month >= 9 ? autumnYear : autumnYear + 1, month);
    }

    private static LocalDate day(int day, int month, Integer year, LocalDate today) {
        if (year != null) {
            return LocalDate.of(year, month, day);
        }
        return yearMonth(month, today).atDay(day);
    }

    /** «5.10», «05.10.2026», «5.10.26» starting at group {@code first} (day, month, year). */
    private static LocalDate date(Matcher matcher, int first, LocalDate today) {
        int day = Integer.parseInt(matcher.group(first));
        int month = Integer.parseInt(matcher.group(first + 1));
        String rawYear = matcher.group(first + 2);
        Integer year = rawYear == null ? null
                : rawYear.length() == 2 ? 2000 + Integer.parseInt(rawYear) : Integer.parseInt(rawYear);
        return day(day, month, year, today);
    }

    private static int month(String word) {
        for (MonthForm form : MONTHS) {
            if (word.matches(form.regex())) {
                return form.month();
            }
        }
        throw new NumberFormatException("not a month: " + word);
    }

    private static QueryDsl.Period range(LocalDate from, LocalDate to) {
        return to.isBefore(from) ? null : new QueryDsl.Period(from, to);
    }

    private record MonthForm(String regex, int month) {
    }

    private record Rule(Pattern pattern, Function<Matcher, QueryDsl.Period> read) {
    }
}
