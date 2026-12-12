package ua.vtc.rozklad.core.journal.internal.finals;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.Collections;
import java.util.Map;
import java.util.Objects;
import java.util.TreeMap;
import ua.vtc.rozklad.core.journal.JournalFinals.Control;
import ua.vtc.rozklad.core.journal.internal.controlperiod.Rounding;

/**
 * A final formula (J-03): the preset of the semester part, the КП weights by number (KP_WEIGHTED), the exam's
 * weight (applied only when the control form is an exam), the rounding to a whole grade and, on a gradebook's own
 * formula, the control form it sets ({@code null}: the load's).
 *
 * @param pinned what a close pinned on the gradebook ({@code ROW}: the row is the college's formula copied,
 *               {@code CONTROL}: the control form was written in); {@code null}: set by a person
 */
public record FinalFormula(FormulaScope scope, FinalPreset preset, Map<Integer, BigDecimal> kpWeights,
                           BigDecimal examWeight, Rounding rounding, Control controlForm, long version,
                           String updatedBy, Instant updatedAt, String pinned) {

    /** DEC-24: the mean of the КП, half up; with an exam 0,5 semester + 0,5 exam. */
    public static final FinalFormula DEFAULT = new FinalFormula(FormulaScope.COLLEGE, FinalPreset.KP_AVERAGE,
            Map.of(), new BigDecimal("0.5"), Rounding.HALF_UP, null, 0, null, null, null);

    public FinalFormula {
        Objects.requireNonNull(scope, "scope");
        Objects.requireNonNull(preset, "preset");
        Objects.requireNonNull(examWeight, "examWeight");
        Objects.requireNonNull(rounding, "rounding");
        kpWeights = Collections.unmodifiableMap(new TreeMap<>(kpWeights));
    }

    /** The same rules with the control form set: what a close pins on the gradebook. */
    FinalFormula withControlForm(Control control) {
        return new FinalFormula(FormulaScope.GRADEBOOK, preset, kpWeights, examWeight, rounding, control, version,
                updatedBy, updatedAt, pinned);
    }

    /** The same computation rules (scope, version and author aside). */
    boolean sameRules(FinalFormula other) {
        return preset == other.preset && rounding == other.rounding && controlForm == other.controlForm
                && examWeight.compareTo(other.examWeight) == 0 && sameWeights(other.kpWeights);
    }

    private boolean sameWeights(Map<Integer, BigDecimal> other) {
        if (!kpWeights.keySet().equals(other.keySet())) {
            return false;
        }
        return kpWeights.entrySet().stream().allMatch(e -> e.getValue().compareTo(other.get(e.getKey())) == 0);
    }
}
