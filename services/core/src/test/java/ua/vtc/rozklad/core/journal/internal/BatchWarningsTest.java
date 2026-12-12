package ua.vtc.rozklad.core.journal.internal;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import ua.vtc.rozklad.core.journal.GradeScale;

/** The «55 → 5» hint of a cell batch (lane 3-1a): which out-of-scale grades get a suggestion. */
class BatchWarningsTest {

    @ParameterizedTest(name = "{0} on {1} -> {2}")
    @CsvSource({
            "55, FIVE, 5",
            "44, FIVE, 4",
            "11, FIVE, 1",
            "555, FIVE, 5",
            "66, FIVE, ",
            "54, FIVE, ",
            "5, FIVE, ",
            "3, FIVE, ",
            "55, TWELVE, 5",
            "11, TWELVE, ",
            "99, TWELVE, 9",
            "555, HUNDRED, 5",
            "55, HUNDRED, ",
            "0, FIVE, "
    })
    void suggestsTheSingleDigitOfARepeatedOne(int grade, GradeScale scale, Integer expected) {
        assertThat(EntryBatchService.repeatedDigit(grade, scale)).isEqualTo(expected);
    }
}
