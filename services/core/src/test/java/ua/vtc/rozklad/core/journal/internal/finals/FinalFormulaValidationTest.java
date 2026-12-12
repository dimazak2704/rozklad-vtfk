package ua.vtc.rozklad.core.journal.internal.finals;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.math.BigDecimal;
import java.util.List;
import org.junit.jupiter.api.Test;
import ua.vtc.rozklad.core.journal.JournalFinals.Control;
import ua.vtc.rozklad.core.journal.internal.controlperiod.Rounding;
import ua.vtc.rozklad.core.journal.internal.finals.FinalsDtos.FinalFormulaRequest;
import ua.vtc.rozklad.core.journal.internal.finals.FinalsDtos.KpWeightDto;
import ua.vtc.rozklad.core.shared.error.FieldValidationException;

/** The PUT body of a final formula: what is accepted and every problem it reports at once. */
class FinalFormulaValidationTest {

    @Test
    void acceptsAWeightedFormulaAndKeepsTheWeightsByNumber() {
        FinalFormula formula = FinalFormulaService.validate(request(FinalPreset.KP_WEIGHTED,
                List.of(new KpWeightDto(2, new BigDecimal("0.60")), new KpWeightDto(1, new BigDecimal("0.4"))),
                "0.6", Rounding.FLOOR, Control.EXAM), FormulaScope.GRADEBOOK);

        assertThat(formula.kpWeights()).containsOnlyKeys(1, 2);
        assertThat(formula.kpWeights().get(2)).isEqualByComparingTo("0.6");
        assertThat(formula.examWeight()).isEqualByComparingTo("0.6");
        assertThat(formula.controlForm()).isEqualTo(Control.EXAM);
        assertThat(formula.rounding()).isEqualTo(Rounding.FLOOR);
    }

    @Test
    void defaultsTheExamWeightToAHalf() {
        FinalFormula formula = FinalFormulaService.validate(request(FinalPreset.KP_AVERAGE, null, null,
                Rounding.HALF_UP, null), FormulaScope.COLLEGE);

        assertThat(formula.examWeight()).isEqualByComparingTo("0.5");
        assertThat(formula.sameRules(FinalFormula.DEFAULT)).isTrue();
    }

    @Test
    void reportsEveryProblemAtOnce() {
        FinalFormulaRequest request = new FinalFormulaRequest(FinalPreset.KP_WEIGHTED,
                List.of(new KpWeightDto(1, BigDecimal.ONE), new KpWeightDto(1, BigDecimal.ONE),
                        new KpWeightDto(0, new BigDecimal("-1")), new KpWeightDto(3, new BigDecimal("0.0001"))),
                new BigDecimal("1.5"), null, Control.CREDIT, true, 0L, null);

        assertThatThrownBy(() -> FinalFormulaService.validate(request, FormulaScope.COLLEGE))
                .isInstanceOfSatisfying(FieldValidationException.class, problem ->
                        assertThat(problem.getErrors()).extracting("field").containsExactlyInAnyOrder(
                                "rounding", "examWeight", "controlForm", "inherit", "kpWeights[1].number",
                                "kpWeights[2].number", "kpWeights[2].weight", "kpWeights[3].weight"));
    }

    @Test
    void refusesWeightsOutsideTheWeightedPresetAndAWeightedPresetWithoutThem() {
        assertThatThrownBy(() -> FinalFormulaService.validate(request(FinalPreset.KP_AVERAGE,
                List.of(new KpWeightDto(1, BigDecimal.ONE)), "0.5", Rounding.HALF_UP, null), FormulaScope.GRADEBOOK))
                .isInstanceOfSatisfying(FieldValidationException.class, problem ->
                        assertThat(problem.getErrors()).extracting("message")
                                .containsExactly(FinalFormulaService.WEIGHTS_NOT_USED));
        assertThatThrownBy(() -> FinalFormulaService.validate(request(FinalPreset.KP_WEIGHTED, List.of(), "0.5",
                Rounding.HALF_UP, null), FormulaScope.GRADEBOOK))
                .isInstanceOfSatisfying(FieldValidationException.class, problem ->
                        assertThat(problem.getErrors()).extracting("message")
                                .containsExactly(FinalFormulaService.WEIGHTS_REQUIRED));
        assertThatThrownBy(() -> FinalFormulaService.validate(request(null, null, "0", Rounding.HALF_UP, null),
                FormulaScope.GRADEBOOK))
                .isInstanceOfSatisfying(FieldValidationException.class, problem ->
                        assertThat(problem.getErrors()).extracting("field").containsExactlyInAnyOrder("preset", "examWeight"));
    }

    private static FinalFormulaRequest request(FinalPreset preset, List<KpWeightDto> weights, String examWeight,
                                               Rounding rounding, Control control) {
        return new FinalFormulaRequest(preset, weights, examWeight == null ? null : new BigDecimal(examWeight),
                rounding, control, null, 0L, null);
    }
}
