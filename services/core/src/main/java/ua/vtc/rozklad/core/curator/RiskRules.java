package ua.vtc.rozklad.core.curator;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Objects;
import java.util.UUID;

/**
 * The transparent risk rules of C-06: a pure function from what is known about a student to the reasons that make
 * them «у ризику» under the curator rule set ({@link RiskParameters}). A student is at risk when any reason fires.
 * Every reason carries the measured value and the threshold, so the UI can say exactly why.
 *
 * <ul>
 *   <li>{@link Rule#TWOS}: unsatisfactory grades in one discipline at or above {@code twosMin};</li>
 *   <li>{@link Rule#NOT_CERTIFIED}: «на» cells in one discipline at or above {@code notCertifiedMin};</li>
 *   <li>{@link Rule#AVERAGE}: a discipline average, in five points after the rating conversion, strictly below
 *       {@code averageBelow} (3.00 is not below 3.00);</li>
 *   <li>{@link Rule#ABSENCES}: the absence level at or above {@code absenceLevel};</li>
 *   <li>{@link Rule#DEBTS}: academic debts at or above {@code debtsMin}; skipped while debts are unknown
 *       ({@code null}: the journal has no debts before lane 4-2a).</li>
 * </ul>
 */
public final class RiskRules {

    private RiskRules() {
    }

    /** A rule of the set, in the order reasons are reported. */
    public enum Rule {
        TWOS, NOT_CERTIFIED, AVERAGE, ABSENCES, DEBTS
    }

    /**
     * What the rules read about one discipline of the student.
     *
     * @param averageFive the discipline average converted to five points; {@code null} without counted grades
     */
    public record DisciplineResult(UUID disciplineId, int twos, int notCertified, BigDecimal averageFive) {

        public DisciplineResult {
            Objects.requireNonNull(disciplineId, "disciplineId");
            if (twos < 0 || notCertified < 0) {
                throw new IllegalArgumentException("Counts are never negative");
            }
        }
    }

    /**
     * What the rules read about one student.
     *
     * @param measuredHours the unexcused hours the absence level was measured on (shown as the reason's value)
     * @param debts         academic debts; {@code null} while unknown
     */
    public record Input(List<DisciplineResult> disciplines, AbsenceLevel absenceLevel, int measuredHours,
                        Integer debts) {

        public Input {
            disciplines = List.copyOf(disciplines);
            Objects.requireNonNull(absenceLevel, "absenceLevel");
        }
    }

    /**
     * One fired rule.
     *
     * @param disciplineId the discipline of a per-discipline rule; {@code null} for ABSENCES and DEBTS
     * @param value        what was measured (twos, «на» cells, the average, unexcused hours, debts)
     * @param threshold    the parameter it was compared with (for ABSENCES the hours of the level's threshold)
     */
    public record Reason(Rule rule, UUID disciplineId, BigDecimal value, BigDecimal threshold) {

        public Reason {
            Objects.requireNonNull(rule, "rule");
            Objects.requireNonNull(value, "value");
            Objects.requireNonNull(threshold, "threshold");
        }
    }

    /** The reasons that fire for the student, by rule and then by the order of {@code input.disciplines()}. */
    public static List<Reason> evaluate(CuratorRules rules, Input input) {
        Objects.requireNonNull(rules, "rules");
        Objects.requireNonNull(input, "input");
        RiskParameters risk = rules.risk();
        List<Reason> reasons = new ArrayList<>();
        for (DisciplineResult discipline : input.disciplines()) {
            if (discipline.twos() >= risk.twosMin()) {
                reasons.add(new Reason(Rule.TWOS, discipline.disciplineId(), BigDecimal.valueOf(discipline.twos()),
                        BigDecimal.valueOf(risk.twosMin())));
            }
            if (discipline.notCertified() >= risk.notCertifiedMin()) {
                reasons.add(new Reason(Rule.NOT_CERTIFIED, discipline.disciplineId(),
                        BigDecimal.valueOf(discipline.notCertified()), BigDecimal.valueOf(risk.notCertifiedMin())));
            }
            if (discipline.averageFive() != null && discipline.averageFive().compareTo(risk.averageBelow()) < 0) {
                reasons.add(new Reason(Rule.AVERAGE, discipline.disciplineId(), discipline.averageFive(),
                        risk.averageBelow()));
            }
        }
        if (input.absenceLevel().atLeast(risk.absenceLevel())) {
            int threshold = risk.absenceLevel() == AbsenceLevel.CRITICAL ? rules.absenceCriticalHours()
                    : rules.absenceWarnHours();
            reasons.add(new Reason(Rule.ABSENCES, null, BigDecimal.valueOf(input.measuredHours()),
                    BigDecimal.valueOf(threshold)));
        }
        if (input.debts() != null && input.debts() >= risk.debtsMin()) {
            reasons.add(new Reason(Rule.DEBTS, null, BigDecimal.valueOf(input.debts()),
                    BigDecimal.valueOf(risk.debtsMin())));
        }
        reasons.sort(Comparator.comparing(Reason::rule));
        return List.copyOf(reasons);
    }
}
