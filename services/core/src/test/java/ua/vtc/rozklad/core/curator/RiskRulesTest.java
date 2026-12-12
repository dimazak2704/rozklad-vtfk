package ua.vtc.rozklad.core.curator;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.math.BigDecimal;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import ua.vtc.rozklad.core.curator.RiskRules.DisciplineResult;
import ua.vtc.rozklad.core.curator.RiskRules.Input;
import ua.vtc.rozklad.core.curator.RiskRules.Reason;
import ua.vtc.rozklad.core.curator.RiskRules.Rule;

/** The boundaries of every risk rule under the default rule set (2 twos, 1 «на», average below 3.00, WARN, 1 debt). */
class RiskRulesTest {

    private static final UUID STP = UUID.fromString("d0000000-0000-4000-8000-000000000001");
    private static final UUID NDKS = UUID.fromString("d0000000-0000-4000-8000-000000000002");

    private static final CuratorRules DEFAULTS = rules(AbsenceLevel.WARN);

    @Test
    void aStudentWithNothingWrongIsNotAtRisk() {
        assertThat(RiskRules.evaluate(DEFAULTS, input(List.of(new DisciplineResult(STP, 1, 0, new BigDecimal("4.20"))),
                AbsenceLevel.NONE, 0, null))).isEmpty();
        assertThat(RiskRules.evaluate(DEFAULTS, input(List.of(), AbsenceLevel.NONE, 0, null))).isEmpty();
    }

    @Test
    void twosFireAtTheThresholdInOneDiscipline() {
        assertThat(rules(evaluate(new DisciplineResult(STP, 1, 0, null)))).isEmpty();
        List<Reason> reasons = evaluate(new DisciplineResult(STP, 2, 0, null));
        assertThat(reasons).containsExactly(new Reason(Rule.TWOS, STP, BigDecimal.valueOf(2), BigDecimal.valueOf(2)));
    }

    @Test
    void twosOfDifferentDisciplinesAreNotAddedUp() {
        assertThat(evaluate(new DisciplineResult(STP, 1, 0, null), new DisciplineResult(NDKS, 1, 0, null)))
                .isEmpty();
    }

    @Test
    void oneNotCertifiedCellIsARiskByDefault() {
        assertThat(evaluate(new DisciplineResult(STP, 0, 1, null)))
                .extracting(Reason::rule).containsExactly(Rule.NOT_CERTIFIED);
        assertThat(evaluate(new DisciplineResult(STP, 0, 0, null))).isEmpty();
    }

    @Test
    void anAverageStrictlyBelowTheLimitIsARisk() {
        assertThat(evaluate(new DisciplineResult(STP, 0, 0, new BigDecimal("3.00")))).isEmpty();
        assertThat(evaluate(new DisciplineResult(STP, 0, 0, new BigDecimal("3")))).isEmpty();
        assertThat(evaluate(new DisciplineResult(STP, 0, 0, new BigDecimal("2.99"))))
                .containsExactly(new Reason(Rule.AVERAGE, STP, new BigDecimal("2.99"), new BigDecimal("3.00")));
        assertThat(evaluate(new DisciplineResult(STP, 0, 0, null))).isEmpty();
    }

    @Test
    void absencesFireFromTheConfiguredLevelWithTheLevelsThreshold() {
        assertThat(RiskRules.evaluate(DEFAULTS, input(List.of(), AbsenceLevel.NONE, 19, null))).isEmpty();
        assertThat(RiskRules.evaluate(DEFAULTS, input(List.of(), AbsenceLevel.WARN, 20, null)))
                .containsExactly(new Reason(Rule.ABSENCES, null, BigDecimal.valueOf(20), BigDecimal.valueOf(20)));

        CuratorRules critical = rules(AbsenceLevel.CRITICAL);
        assertThat(RiskRules.evaluate(critical, input(List.of(), AbsenceLevel.WARN, 39, null))).isEmpty();
        assertThat(RiskRules.evaluate(critical, input(List.of(), AbsenceLevel.CRITICAL, 41, null)))
                .containsExactly(new Reason(Rule.ABSENCES, null, BigDecimal.valueOf(41), BigDecimal.valueOf(40)));
    }

    @Test
    void debtsCountOnlyWhenKnown() {
        assertThat(RiskRules.evaluate(DEFAULTS, input(List.of(), AbsenceLevel.NONE, 0, null))).isEmpty();
        assertThat(RiskRules.evaluate(DEFAULTS, input(List.of(), AbsenceLevel.NONE, 0, 0))).isEmpty();
        assertThat(RiskRules.evaluate(DEFAULTS, input(List.of(), AbsenceLevel.NONE, 0, 1)))
                .extracting(Reason::rule).containsExactly(Rule.DEBTS);
    }

    @Test
    void reasonsComeByRuleThenByDisciplineOrder() {
        List<Reason> reasons = RiskRules.evaluate(DEFAULTS, input(List.of(
                new DisciplineResult(STP, 3, 0, new BigDecimal("2.10")),
                new DisciplineResult(NDKS, 2, 1, null)), AbsenceLevel.CRITICAL, 44, 2));
        assertThat(reasons).extracting(Reason::rule, Reason::disciplineId).containsExactly(
                org.assertj.core.groups.Tuple.tuple(Rule.TWOS, STP),
                org.assertj.core.groups.Tuple.tuple(Rule.TWOS, NDKS),
                org.assertj.core.groups.Tuple.tuple(Rule.NOT_CERTIFIED, NDKS),
                org.assertj.core.groups.Tuple.tuple(Rule.AVERAGE, STP),
                org.assertj.core.groups.Tuple.tuple(Rule.ABSENCES, null),
                org.assertj.core.groups.Tuple.tuple(Rule.DEBTS, null));
    }

    @Test
    void stricterParametersChangeTheVerdict() {
        CuratorRules strict = new CuratorRules(3, 20, 40, ThresholdScope.SEMESTER,
                new RiskParameters(1, 3, new BigDecimal("3.50"), AbsenceLevel.WARN, 1));
        List<Reason> reasons = RiskRules.evaluate(strict, input(List.of(
                new DisciplineResult(STP, 1, 2, new BigDecimal("3.40"))), AbsenceLevel.NONE, 0, null));
        assertThat(reasons).extracting(Reason::rule).containsExactly(Rule.TWOS, Rule.AVERAGE);
    }

    @Test
    void badInputIsRefused() {
        assertThatThrownBy(() -> new DisciplineResult(STP, -1, 0, null)).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> new Input(List.of(), null, 0, null)).isInstanceOf(NullPointerException.class);
    }

    private static List<Reason> evaluate(DisciplineResult... disciplines) {
        return RiskRules.evaluate(DEFAULTS, input(List.of(disciplines), AbsenceLevel.NONE, 0, null));
    }

    private static List<Rule> rules(List<Reason> reasons) {
        return reasons.stream().map(Reason::rule).toList();
    }

    private static Input input(List<DisciplineResult> disciplines, AbsenceLevel level, int hours, Integer debts) {
        return new Input(disciplines, level, hours, debts);
    }

    private static CuratorRules rules(AbsenceLevel from) {
        return new CuratorRules(0, 20, 40, ThresholdScope.SEMESTER,
                new RiskParameters(2, 1, new BigDecimal("3.00"), from, 1));
    }
}
