package ua.vtc.rozklad.core.rating.internal.forecast;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.util.List;
import java.util.Objects;
import ua.vtc.rozklad.core.journal.GradeScale;
import ua.vtc.rozklad.core.rating.RatingCandidate.Kind;

/**
 * What a discipline's semester result will probably be, from what the student sees in the gradebook (S-08,
 * labelled «прогноз»). Until the semester finals are readable (3-1a, a later wave for this module) it follows the
 * college's default final rule (DEC-24): the mean of the control periods (КП) that have a value, HALF_UP to a whole
 * grade; without any КП value the running average of the gradebook; without either, no result. A mean below the
 * scale (mostly «на») is «на» when the student has «на» cells, otherwise the scale's lowest grade. Pure.
 */
public final class Predictions {

    private Predictions() {
    }

    /**
     * @param controlPeriods values of the gradebook's КП the student sees ({@code null} entries: no value yet)
     * @param average        the gradebook's running average in its scale; {@code null} when nothing counts
     * @param notCertified   «на» cells the student has in the gradebook
     */
    public static Prediction predict(GradeScale scale, List<BigDecimal> controlPeriods, BigDecimal average,
                                     int notCertified) {
        Objects.requireNonNull(scale, "scale");
        List<BigDecimal> values = controlPeriods.stream().filter(Objects::nonNull).toList();
        Source source;
        BigDecimal value;
        if (!values.isEmpty()) {
            source = Source.CONTROL_PERIODS;
            value = values.stream().reduce(BigDecimal.ZERO, BigDecimal::add)
                    .divide(BigDecimal.valueOf(values.size()), 2, RoundingMode.HALF_UP);
        } else if (average != null) {
            source = Source.AVERAGE;
            value = average;
        } else {
            return new Prediction(Source.NONE, null, Kind.MISSING, null);
        }
        int grade = value.setScale(0, RoundingMode.HALF_UP).intValueExact();
        if (grade < scale.min()) {
            return notCertified > 0 ? new Prediction(source, value, Kind.NOT_CERTIFIED, null)
                    : new Prediction(source, value, Kind.GRADE, scale.min());
        }
        return new Prediction(source, value, Kind.GRADE, Math.min(grade, scale.max()));
    }

    /** Where the predicted result comes from. */
    public enum Source {
        /** The mean of the КП values (DEC-24's default final). */
        CONTROL_PERIODS,
        /** The running average: no КП has a value yet. */
        AVERAGE,
        /** Nothing to predict from. */
        NONE,
        /** The student typed it in a what-if simulation. */
        SIMULATED
    }

    /**
     * @param value the unrounded basis in the gradebook's scale; {@code null} for {@link Source#NONE}
     * @param grade a whole grade of the scale for {@link Kind#GRADE}, otherwise {@code null}
     */
    public record Prediction(Source source, BigDecimal value, Kind kind, Integer grade) {
    }
}
