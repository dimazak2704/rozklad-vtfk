package ua.vtc.rozklad.core.journal.internal.finals;

import java.math.BigDecimal;
import java.math.MathContext;
import java.math.RoundingMode;
import java.util.ArrayList;
import java.util.List;
import java.util.Objects;
import java.util.UUID;
import java.util.stream.Collectors;
import ua.vtc.rozklad.core.journal.internal.controlperiod.Rounding;

/**
 * A weighted average with its explanation (J-03): the terms' weights are normalised to a sum of 1, the exact mean
 * is rounded once to a whole grade. A term without a value makes the result incomplete (no value): a missing КП or
 * exam is never silently dropped. «на» is a term with the value 0 whose weight is kept. Pure.
 *
 * <p>The explanation's text reads like the teacher would write it: «КП1 4 ×0,5 + КП2 5 ×0,5 = 4,5 → 5».
 */
public final class WeightedAverageCalculator {

    /** Decimals of the exact mean in the explanation («4,5», «3,67»). */
    public static final int EXACT_DECIMALS = 2;
    /** Decimals of a normalised weight («0,333»). */
    public static final int WEIGHT_DECIMALS = 3;

    private static final MathContext EXACT = new MathContext(20, RoundingMode.HALF_EVEN);

    private WeightedAverageCalculator() {
    }

    /** Why a term has the value it has (or none). */
    public enum Note {
        /** A plain value. */
        NONE,
        /** «на»: counts as 0, its weight kept. */
        NOT_CERTIFIED,
        /** A КП with fewer grades than its minimum («н/а — замало оцінок»). */
        TOO_FEW_GRADES,
        /** Nothing to count yet (a КП without grades, no exam grade, no grades at all). */
        MISSING
    }

    /**
     * A part of the average.
     *
     * @param key      a stable key («KP1», «EXAM», «AVERAGE»)
     * @param label    how the explanation names it («КП1», «Іспит», «Середній бал»)
     * @param columnId the column the value comes from ({@code null}: the row average)
     * @param value    the value ({@code null}: missing)
     * @param weight   the weight, before normalisation; a term with weight 0 is left out
     */
    public record Term(String key, String label, UUID columnId, BigDecimal value, BigDecimal weight, Note note) {

        public Term {
            Objects.requireNonNull(key, "key");
            Objects.requireNonNull(label, "label");
            Objects.requireNonNull(weight, "weight");
            Objects.requireNonNull(note, "note");
            if (weight.signum() < 0) {
                throw new IllegalArgumentException("weight must be >= 0");
            }
        }
    }

    /**
     * The average.
     *
     * @param terms the terms with normalised weights (zero-weight terms left out)
     * @param exact the exact mean to {@link #EXACT_DECIMALS} half up, more when needed to agree with {@code value}
     *              ({@code null}: incomplete or no terms)
     * @param value the mean rounded to a whole grade with the rounding ({@code null}: incomplete or no terms)
     * @param text  the explanation in Ukrainian
     */
    public record Result(List<Term> terms, BigDecimal exact, BigDecimal value, Rounding rounding, String text) {

        public Result {
            terms = List.copyOf(terms);
            Objects.requireNonNull(rounding, "rounding");
        }

        public boolean complete() {
            return value != null;
        }

        /** The terms without a value. */
        public List<Term> missing() {
            return terms.stream().filter(term -> term.value() == null).toList();
        }
    }

    /** The weighted average of the terms, rounded to a whole number. */
    public static Result compute(List<Term> terms, Rounding rounding) {
        Objects.requireNonNull(rounding, "rounding");
        List<Term> weighted = terms.stream().filter(term -> term.weight().signum() > 0).toList();
        BigDecimal total = weighted.stream().map(Term::weight).reduce(BigDecimal.ZERO, BigDecimal::add);
        if (weighted.isEmpty()) {
            return new Result(List.of(), null, null, rounding, "Немає з чого рахувати.");
        }
        List<Term> normalised = new ArrayList<>(weighted.size());
        BigDecimal sum = BigDecimal.ZERO;
        boolean complete = true;
        for (Term term : weighted) {
            BigDecimal share = term.weight().divide(total, EXACT);
            normalised.add(new Term(term.key(), term.label(), term.columnId(), term.value(),
                    share.setScale(WEIGHT_DECIMALS, RoundingMode.HALF_UP).stripTrailingZeros(), term.note()));
            if (term.value() == null) {
                complete = false;
            } else {
                sum = sum.add(term.value().multiply(share, EXACT), EXACT);
            }
        }
        if (!complete) {
            return new Result(normalised, null, null, rounding, text(normalised, null, null));
        }
        BigDecimal value = sum.setScale(0, rounding.mode());
        BigDecimal exact = shown(sum, value, rounding);
        return new Result(normalised, exact, value, rounding, text(normalised, exact, value));
    }

    /**
     * The exact mean to {@link #EXACT_DECIMALS}, or more decimals when two would read as another grade (4,495 shown
     * as «4,50» but rounded half up to 4): the explanation never contradicts the value.
     */
    static BigDecimal shown(BigDecimal sum, BigDecimal value, Rounding rounding) {
        int decimals = EXACT_DECIMALS;
        BigDecimal shown = sum.setScale(decimals, RoundingMode.HALF_UP);
        while (shown.setScale(0, rounding.mode()).compareTo(value) != 0 && decimals < 8) {
            decimals++;
            shown = sum.setScale(decimals, RoundingMode.HALF_UP);
        }
        return shown;
    }

    /** «КП1 4 ×0,5 + КП2 5 ×0,5 = 4,5 → 5»; a single term: «Середній бал 3,67 → 4»; missing parts named. */
    static String text(List<Term> terms, BigDecimal exact, BigDecimal value) {
        if (exact == null) {
            String missing = terms.stream().filter(term -> term.value() == null).map(Term::label)
                    .collect(Collectors.joining(", "));
            return "Ще немає: " + missing + ".";
        }
        if (terms.size() == 1) {
            return part(terms.getFirst(), false) + " → " + number(value);
        }
        String parts = terms.stream().map(term -> part(term, true)).collect(Collectors.joining(" + "));
        return parts + " = " + number(exact) + " → " + number(value);
    }

    private static String part(Term term, boolean withWeight) {
        String value = term.note() == Note.NOT_CERTIFIED ? "на (0)" : number(term.value());
        return term.label() + " " + value + (withWeight ? " ×" + number(term.weight()) : "");
    }

    /** A number as the college writes it: no trailing zeros, a decimal comma («4,5», «3», «0,25»). */
    public static String number(BigDecimal value) {
        if (value == null) {
            return "—";
        }
        BigDecimal plain = value.stripTrailingZeros();
        if (plain.scale() < 0) {
            plain = plain.setScale(0);
        }
        return plain.toPlainString().replace('.', ',');
    }
}
