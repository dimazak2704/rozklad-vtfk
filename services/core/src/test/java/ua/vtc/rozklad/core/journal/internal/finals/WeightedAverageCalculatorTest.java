package ua.vtc.rozklad.core.journal.internal.finals;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.math.BigDecimal;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.api.Test;
import ua.vtc.rozklad.core.journal.internal.controlperiod.Rounding;
import ua.vtc.rozklad.core.journal.internal.finals.WeightedAverageCalculator.Note;
import ua.vtc.rozklad.core.journal.internal.finals.WeightedAverageCalculator.Result;
import ua.vtc.rozklad.core.journal.internal.finals.WeightedAverageCalculator.Term;

class WeightedAverageCalculatorTest {

    @Test
    void explainsTheWeightedMeanLikeTheTeacherWritesIt() {
        Result result = WeightedAverageCalculator.compute(List.of(term("КП1", "4", "1"), term("КП2", "5", "1")),
                Rounding.HALF_UP);

        assertThat(result.value()).isEqualByComparingTo("5");
        assertThat(result.exact()).isEqualByComparingTo("4.5");
        assertThat(result.text()).isEqualTo("КП1 4 ×0,5 + КП2 5 ×0,5 = 4,5 → 5");
        assertThat(result.terms()).extracting(Term::weight).containsExactly(new BigDecimal("0.5"),
                new BigDecimal("0.5"));
    }

    /** The rounding table of DEC-24: half up by default, down and up on request; the mean is rounded once. */
    @ParameterizedTest(name = "{0} and {1} with {2} -> {3}")
    @CsvSource({
            "4, 5, HALF_UP, 5",
            "4, 5, FLOOR, 4",
            "4, 5, CEIL, 5",
            "3, 4, HALF_UP, 4",
            "4, 4, FLOOR, 4",
            "9, 10, HALF_UP, 10",
            "9, 10, FLOOR, 9",
            "2, 3, CEIL, 3",
            "0, 5, HALF_UP, 3",
            "0, 4, HALF_UP, 2",
            "1, 2, FLOOR, 1"
    })
    void roundsTheMeanOnce(String first, String second, Rounding rounding, String expected) {
        Result result = WeightedAverageCalculator.compute(List.of(term("КП1", first, "1"), term("КП2", second, "1")),
                rounding);

        assertThat(result.value()).isEqualByComparingTo(expected);
    }

    @Test
    void normalisesWeightsAndRoundsThirdsWithoutDrift() {
        Result result = WeightedAverageCalculator.compute(
                List.of(term("КП1", "4", "1"), term("КП2", "4", "1"), term("КП3", "3", "1")), Rounding.HALF_UP);

        assertThat(result.exact()).isEqualByComparingTo("3.67");
        assertThat(result.value()).isEqualByComparingTo("4");
        assertThat(result.text()).isEqualTo("КП1 4 ×0,333 + КП2 4 ×0,333 + КП3 3 ×0,333 = 3,67 → 4");
    }

    @Test
    void showsMoreDecimalsWhenTwoWouldContradictTheValue() {
        // 4,495 з двома знаками читалося б як «4,50», але ціла оцінка HALF_UP — 4
        Result result = WeightedAverageCalculator.compute(
                List.of(term("КП1", "4.99", "0.5"), term("КП2", "4", "0.5")), Rounding.HALF_UP);

        assertThat(result.value()).isEqualByComparingTo("4");
        assertThat(result.exact()).isEqualByComparingTo("4.495");
        assertThat(result.text()).endsWith("= 4,495 → 4");
    }

    @Test
    void anyMissingTermLeavesTheResultIncomplete() {
        Result result = WeightedAverageCalculator.compute(
                List.of(term("КП1", "5", "1"), new Term("EXAM", "Іспит", UUID.randomUUID(), null, BigDecimal.ONE,
                        Note.MISSING)), Rounding.HALF_UP);

        assertThat(result.complete()).isFalse();
        assertThat(result.value()).isNull();
        assertThat(result.exact()).isNull();
        assertThat(result.missing()).extracting(Term::label).containsExactly("Іспит");
        assertThat(result.text()).isEqualTo("Ще немає: Іспит.");
    }

    @Test
    void notCertifiedCountsAsZeroWithItsWeightKept() {
        Result result = WeightedAverageCalculator.compute(List.of(term("КП1", "5", "1"),
                new Term("KP2", "КП2", null, BigDecimal.ZERO, BigDecimal.ONE, Note.NOT_CERTIFIED)), Rounding.HALF_UP);

        assertThat(result.exact()).isEqualByComparingTo("2.5");
        assertThat(result.value()).isEqualByComparingTo("3");
        assertThat(result.text()).isEqualTo("КП1 5 ×0,5 + КП2 на (0) ×0,5 = 2,5 → 3");
    }

    @Test
    void leavesZeroWeightTermsOutAndExplainsASingleTermPlainly() {
        Result result = WeightedAverageCalculator.compute(List.of(term("Середній бал", "3.67", "1"),
                term("КП9", "1", "0")), Rounding.HALF_UP);

        assertThat(result.terms()).hasSize(1);
        assertThat(result.text()).isEqualTo("Середній бал 3,67 → 4");
    }

    @Test
    void nothingToCountGivesNoValue() {
        Result result = WeightedAverageCalculator.compute(List.of(), Rounding.HALF_UP);

        assertThat(result.value()).isNull();
        assertThat(result.text()).isEqualTo("Немає з чого рахувати.");
    }

    @Test
    void refusesANegativeWeight() {
        assertThatThrownBy(() -> term("КП1", "4", "-1")).isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    void writesNumbersWithADecimalComma() {
        assertThat(WeightedAverageCalculator.number(new BigDecimal("4.50"))).isEqualTo("4,5");
        assertThat(WeightedAverageCalculator.number(new BigDecimal("10.00"))).isEqualTo("10");
        assertThat(WeightedAverageCalculator.number(new BigDecimal("1E+1"))).isEqualTo("10");
        assertThat(WeightedAverageCalculator.number(null)).isEqualTo("—");
    }

    private static Term term(String label, String value, String weight) {
        return new Term(label, label, null, new BigDecimal(value), new BigDecimal(weight), Note.NONE);
    }
}
