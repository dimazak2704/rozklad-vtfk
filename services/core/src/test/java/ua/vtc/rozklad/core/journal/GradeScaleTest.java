package ua.vtc.rozklad.core.journal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import org.junit.jupiter.api.Test;
import ua.vtc.rozklad.core.journal.RatingConversion.Band;

/** The grade scales of D-F1 and the rating's conversion table to five points. */
class GradeScaleTest {

    @Test
    void eachScaleHasItsBoundsAndItsUnsatisfactoryLevel() {
        assertThat(GradeScale.FIVE.contains(1)).isTrue();
        assertThat(GradeScale.FIVE.contains(0)).isFalse();
        assertThat(GradeScale.FIVE.contains(6)).isFalse();
        assertThat(GradeScale.TWELVE.contains(12)).isTrue();
        assertThat(GradeScale.TWELVE.contains(13)).isFalse();
        assertThat(GradeScale.HUNDRED.contains(0)).isTrue();
        assertThat(GradeScale.HUNDRED.contains(100)).isTrue();
        assertThat(GradeScale.HUNDRED.contains(101)).isFalse();
        assertThat(GradeScale.FIVE.unsatisfactoryMax()).isEqualTo(GradeAverages.UNSATISFACTORY_MAX);
        assertThat(GradeScale.TWELVE.outOfScaleDetail()).isEqualTo("Оцінка — ціле число від 1 до 12.");
    }

    @Test
    void theDefaultTableTurnsTwelvePointsIntoFive() {
        RatingConversion table = RatingConversion.DEFAULT;
        assertThat(List.of(1, 3, 4, 6, 7, 9, 10, 12)).map(grade -> table.toFivePoint(GradeScale.TWELVE, grade))
                .containsExactly(2, 2, 3, 3, 4, 4, 5, 5);
        assertThat(List.of(0, 59, 60, 74, 75, 89, 90, 100))
                .map(grade -> table.toFivePoint(GradeScale.HUNDRED, grade))
                .containsExactly(2, 2, 3, 3, 4, 4, 5, 5);
        assertThat(table.toFivePoint(GradeScale.FIVE, 4)).isEqualTo(4);
        assertThatThrownBy(() -> table.toFivePoint(GradeScale.TWELVE, 13))
                .isInstanceOf(IllegalArgumentException.class);
        assertThat(table.problems()).isEmpty();
    }

    @Test
    void anAverageFallsIntoTheBandThatStartsAtOrBelowIt() {
        RatingConversion table = RatingConversion.DEFAULT;
        assertThat(table.toFivePoint(GradeScale.TWELVE, new BigDecimal("9.50"))).isEqualByComparingTo("4");
        assertThat(table.toFivePoint(GradeScale.TWELVE, new BigDecimal("10.00"))).isEqualByComparingTo("5");
        assertThat(table.toFivePoint(GradeScale.TWELVE, new BigDecimal("0.50"))).as("below the scale")
                .isEqualByComparingTo("2");
        assertThat(table.toFivePoint(GradeScale.FIVE, new BigDecimal("4.25"))).isEqualByComparingTo("4.25");
    }

    @Test
    void aTableWithGapsOverlapsOrFallingValuesIsExplained() {
        List<Band> hundred = RatingConversion.DEFAULT.hundred();
        assertThat(new RatingConversion(List.of(new Band(1, 3, 2), new Band(5, 12, 4)), hundred).problems())
                .containsExactly("Рядки 12-бальної шкали мають іти підряд від 1 до 12 без пропусків.");
        assertThat(new RatingConversion(List.of(new Band(1, 6, 3), new Band(7, 11, 4)), hundred).problems())
                .as("does not reach 12")
                .containsExactly("Рядки 12-бальної шкали мають іти підряд від 1 до 12 без пропусків.");
        assertThat(new RatingConversion(List.of(new Band(1, 6, 4), new Band(7, 12, 3)), hundred).problems())
                .containsExactly("Значення 12-бальної шкали — від 1 до 5 і не меншають зі зростанням оцінки.");
        assertThat(new RatingConversion(List.of(new Band(1, 12, 6)), hundred).problems())
                .containsExactly("Значення 12-бальної шкали — від 1 до 5 і не меншають зі зростанням оцінки.");
        assertThat(new RatingConversion(RatingConversion.DEFAULT.twelve(), List.of()).problems())
                .containsExactly("Таблиця 100-бальної шкали порожня.");
    }

    @Test
    void twosFollowTheGradebooksScale() {
        List<GradeAverages.Cell> cells = List.of(cell(3), cell(2), cell(10));
        assertThat(GradeAverages.summarize(cells).twos()).as("five points: 2 only").isEqualTo(1);
        assertThat(GradeAverages.summarize(cells, GradeScale.TWELVE).twos()).as("twelve points: 3 and 2")
                .isEqualTo(2);
        assertThat(GradeAverages.summarize(List.of(cell(59), cell(60)), GradeScale.HUNDRED).twos()).isEqualTo(1);
        assertThat(GradeAverages.summarize(cells, GradeScale.TWELVE).average()).isEqualByComparingTo("5.00");
    }

    private static GradeAverages.Cell cell(int grade) {
        return new GradeAverages.Cell(ColumnKind.LESSON, ColumnState.ACTIVE, true, LocalDate.of(2026, 10, 1), 1,
                grade, null, null, null);
    }
}
