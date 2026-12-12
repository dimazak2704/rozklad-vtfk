package ua.vtc.rozklad.core.assist.internal.ask;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.List;
import java.util.stream.Collectors;
import ua.vtc.rozklad.core.assist.internal.ask.AskDtos.Chip;
import ua.vtc.rozklad.core.assist.internal.ask.AskDtos.Interpretation;

/** The Ukrainian words of a query: chips and one line for the interpretation. Pure. */
final class QueryLabels {

    private static final DateTimeFormatter DAY = DateTimeFormatter.ofPattern("dd.MM.yyyy");

    private QueryLabels() {
    }

    /**
     * Names of the query's ids, as resolved for the caller ({@code null} when the part is absent).
     *
     * @param student «Прізвище Ім'я»
     */
    record Names(String groupCode, String discipline, String student) {
    }

    static Interpretation interpretation(QueryDsl dsl, Names names) {
        List<Chip> chips = new ArrayList<>();
        if (dsl.metric() != null) {
            chips.add(new Chip("metric", dsl.metric().label()));
        }
        if (names.groupCode() != null) {
            chips.add(new Chip("group", names.groupCode()));
        }
        if (names.discipline() != null) {
            chips.add(new Chip("discipline", names.discipline()));
        }
        if (names.student() != null) {
            chips.add(new Chip("student", names.student()));
        }
        if (dsl.period() != null && dsl.period().from() != null && dsl.period().to() != null) {
            chips.add(new Chip("period", period(dsl.period().from(), dsl.period().to())));
        }
        if (dsl.comparator() != null && dsl.threshold() != null) {
            chips.add(new Chip("threshold", dsl.comparator().label() + " " + number(dsl.threshold())));
        }
        if (dsl.groupBy() != null) {
            chips.add(new Chip("groupBy", dsl.groupBy().label()));
        }
        if (dsl.order() != null) {
            chips.add(new Chip("order", dsl.order().label()));
        }
        if (dsl.limit() != null && dsl.limit() < QueryDsl.MAX_LIMIT) {
            chips.add(new Chip("limit", "перші " + dsl.limit()));
        }
        return new Interpretation(chips.stream().map(Chip::label).collect(Collectors.joining(" · ")), chips);
    }

    /** «20.11.2026» or «01.10.2026–31.10.2026». */
    static String period(LocalDate from, LocalDate to) {
        return from.equals(to) ? DAY.format(from) : DAY.format(from) + "–" + DAY.format(to);
    }

    /** A threshold the Ukrainian way: «2,5», «20». */
    static String number(BigDecimal value) {
        return value.stripTrailingZeros().toPlainString().replace('.', ',');
    }
}
