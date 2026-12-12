package ua.vtc.rozklad.core.rating.internal.forecast;

import static org.assertj.core.api.Assertions.assertThat;

import java.math.BigDecimal;
import java.util.Arrays;
import java.util.List;
import org.junit.jupiter.api.Test;
import ua.vtc.rozklad.core.journal.GradeScale;
import ua.vtc.rozklad.core.rating.RatingCandidate.Kind;
import ua.vtc.rozklad.core.rating.internal.forecast.Predictions.Prediction;
import ua.vtc.rozklad.core.rating.internal.forecast.Predictions.Source;

/** {@link Predictions}: the КП mean first (DEC-24, HALF_UP), then the running average, then nothing; edges. */
class PredictionsTest {

    @Test
    void theMeanOfTheControlPeriodsWithAValueWinsHalfUp() {
        Prediction prediction = Predictions.predict(GradeScale.FIVE,
                Arrays.asList(new BigDecimal("4"), null, new BigDecimal("5")), new BigDecimal("3.10"), 0);

        assertThat(prediction).isEqualTo(new Prediction(Source.CONTROL_PERIODS, new BigDecimal("4.50"), Kind.GRADE,
                5));
    }

    @Test
    void withoutAControlPeriodValueTheRunningAverageCounts() {
        assertThat(Predictions.predict(GradeScale.TWELVE, Arrays.asList((BigDecimal) null), new BigDecimal("9.49"), 0))
                .isEqualTo(new Prediction(Source.AVERAGE, new BigDecimal("9.49"), Kind.GRADE, 9));
        assertThat(Predictions.predict(GradeScale.HUNDRED, List.of(), new BigDecimal("0.40"), 0))
                .isEqualTo(new Prediction(Source.AVERAGE, new BigDecimal("0.40"), Kind.GRADE, 0));
    }

    @Test
    void nothingToPredictFromIsAMissingResult() {
        assertThat(Predictions.predict(GradeScale.FIVE, List.of(), null, 3))
                .isEqualTo(new Prediction(Source.NONE, null, Kind.MISSING, null));
    }

    @Test
    void aMeanBelowTheScaleIsNotCertifiedWithNaCellsAndTheLowestGradeWithout() {
        assertThat(Predictions.predict(GradeScale.FIVE, List.of(), new BigDecimal("0.33"), 2).kind())
                .isEqualTo(Kind.NOT_CERTIFIED);
        assertThat(Predictions.predict(GradeScale.FIVE, List.of(), new BigDecimal("0.33"), 0))
                .isEqualTo(new Prediction(Source.AVERAGE, new BigDecimal("0.33"), Kind.GRADE, 1));
    }
}
