package ua.vtc.rozklad.core.journal.internal.finals;

import static org.assertj.core.api.Assertions.assertThat;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import ua.vtc.rozklad.core.journal.GradeScale;
import ua.vtc.rozklad.core.journal.JournalDebts;
import ua.vtc.rozklad.core.journal.JournalFinals.Control;
import ua.vtc.rozklad.core.journal.JournalFinals.Status;
import ua.vtc.rozklad.core.journal.MarkAverageMode;
import ua.vtc.rozklad.core.journal.internal.controlperiod.Rounding;
import ua.vtc.rozklad.core.journal.internal.finals.FinalCalculator.Book;
import ua.vtc.rozklad.core.journal.internal.finals.FinalCalculator.Cell;
import ua.vtc.rozklad.core.journal.internal.finals.FinalCalculator.Kp;
import ua.vtc.rozklad.core.journal.internal.finals.FinalCalculator.KpValue;
import ua.vtc.rozklad.core.journal.internal.finals.FinalCalculator.Result;
import ua.vtc.rozklad.core.journal.internal.finals.FinalCalculator.Retake;
import ua.vtc.rozklad.core.journal.internal.finals.FinalCalculator.Student;

class FinalCalculatorTest {

    private static final UUID KP1 = UUID.randomUUID();
    private static final UUID KP2 = UUID.randomUUID();
    private static final UUID EXAM = UUID.randomUUID();
    private static final List<Kp> KPS = List.of(new Kp(1, KP1), new Kp(2, KP2));
    private static final Cell ZERO_MARK = new Cell(null, MarkAverageMode.ZERO, BigDecimal.ZERO, null);
    private static final Cell IGNORED_MARK = new Cell(null, MarkAverageMode.IGNORE, null, null);

    @Test
    void defaultIsTheMeanOfTheControlPeriodsHalfUp() {
        Result result = FinalCalculator.compute(book(Control.NONE, FinalFormula.DEFAULT, GradeScale.FIVE),
                student(kps("4", "5"), null, null));

        assertThat(result.status()).isEqualTo(Status.COMPUTED);
        assertThat(result.value()).isEqualByComparingTo("5");
        assertThat(result.display()).isEqualTo("5");
        assertThat(result.passed()).isTrue();
        assertThat(result.computed().text()).isEqualTo("КП1 4 ×0,5 + КП2 5 ×0,5 = 4,5 → 5");
        assertThat(result.fallback()).isFalse();
    }

    @Test
    void weightedPresetUsesTheWeightsByNumberAndLeavesUnweightedPeriodsOut() {
        FinalFormula formula = formula(FinalPreset.KP_WEIGHTED, Map.of(1, new BigDecimal("0.25"), 2,
                new BigDecimal("0.75")), "0.5", Rounding.HALF_UP);
        Result result = FinalCalculator.compute(book(Control.NONE, formula, GradeScale.TWELVE),
                student(kps("8", "12"), null, null));

        assertThat(result.value()).isEqualByComparingTo("11");
        assertThat(result.computed().text()).isEqualTo("КП1 8 ×0,25 + КП2 12 ×0,75 = 11 → 11");

        FinalFormula onlySecond = formula(FinalPreset.KP_WEIGHTED, Map.of(2, BigDecimal.ONE), "0.5",
                Rounding.HALF_UP);
        Result second = FinalCalculator.compute(book(Control.NONE, onlySecond, GradeScale.TWELVE),
                student(kps(null, "7"), null, null));

        assertThat(second.value()).isEqualByComparingTo("7");
        assertThat(second.computed().terms()).hasSize(1);
    }

    @Test
    void gradesAveragePresetIgnoresTheControlPeriods() {
        FinalFormula formula = formula(FinalPreset.GRADES_AVERAGE, Map.of(), "0.5", Rounding.FLOOR);
        Result result = FinalCalculator.compute(book(Control.NONE, formula, GradeScale.TWELVE),
                new Student(kps("12", "12"), null, new BigDecimal("7.8"), null, null));

        assertThat(result.value()).isEqualByComparingTo("7");
        assertThat(result.computed().text()).isEqualTo("Середній бал 7,8 → 7");
    }

    @Test
    void withoutControlPeriodsFallsBackToTheRowAverage() {
        Book book = new Book(Control.NONE, FinalFormula.DEFAULT, GradeScale.FIVE, List.of(), null);
        Result result = FinalCalculator.compute(book, new Student(Map.of(), null, new BigDecimal("3.5"), null, null));

        assertThat(result.value()).isEqualByComparingTo("4");
        assertThat(result.fallback()).isTrue();

        Result nothing = FinalCalculator.compute(book, new Student(Map.of(), null, null, null, null));
        assertThat(nothing.status()).isEqualTo(Status.INCOMPLETE);
        assertThat(nothing.value()).isNull();
        assertThat(nothing.display()).isNull();
    }

    @Test
    void examPresetIsHalfSemesterHalfExam() {
        Result result = FinalCalculator.compute(book(Control.EXAM, FinalFormula.DEFAULT, GradeScale.FIVE),
                student(kps("4", "4"), new Cell(3, null, null, null), null));

        assertThat(result.value()).isEqualByComparingTo("4");
        assertThat(result.computed().exact()).isEqualByComparingTo("3.5");
        assertThat(result.computed().text()).isEqualTo("КП1 4 ×0,25 + КП2 4 ×0,25 + Іспит 3 ×0,5 = 3,5 → 4");
    }

    @Test
    void examWeightIsTheFormulas() {
        FinalFormula formula = formula(FinalPreset.KP_AVERAGE, Map.of(), "0.6", Rounding.HALF_UP);
        Result result = FinalCalculator.compute(book(Control.EXAM, formula, GradeScale.TWELVE),
                student(kps("10", "10"), new Cell(5, null, null, null), null));

        // 10 × 0,4 + 5 × 0,6 = 7
        assertThat(result.value()).isEqualByComparingTo("7");
    }

    @Test
    void missingExamOrExamWithAnIgnoredMarkLeavesTheFinalIncomplete() {
        Book book = book(Control.EXAM, FinalFormula.DEFAULT, GradeScale.FIVE);

        Result noExam = FinalCalculator.compute(book, student(kps("5", "5"), null, null));
        assertThat(noExam.status()).isEqualTo(Status.INCOMPLETE);
        assertThat(noExam.computed().missing()).extracting(WeightedAverageCalculator.Term::key)
                .containsExactly(FinalCalculator.EXAM_KEY);

        Result absent = FinalCalculator.compute(book, student(kps("5", "5"), IGNORED_MARK, null));
        assertThat(absent.status()).isEqualTo(Status.INCOMPLETE);
    }

    @Test
    void notCertifiedExamCountsZeroWithItsCoefficientKept() {
        Result result = FinalCalculator.compute(book(Control.EXAM, FinalFormula.DEFAULT, GradeScale.TWELVE),
                student(kps("10", "10"), ZERO_MARK, null));

        // 10 × 0,5 + 0 × 0,5 = 5: вага іспиту лишається, «на» не викидається з формули
        assertThat(result.value()).isEqualByComparingTo("5");
        assertThat(result.computed().text()).contains("Іспит на (0) ×0,5");
        assertThat(result.passed()).isTrue();
    }

    @Test
    void notCertifiedControlPeriodCountsZero() {
        Map<UUID, KpValue> kps = new HashMap<>(kps("5", null));
        kps.put(KP2, new KpValue(null, false, true));
        Result result = FinalCalculator.compute(book(Control.NONE, FinalFormula.DEFAULT, GradeScale.FIVE),
                student(kps, null, null));

        assertThat(result.value()).isEqualByComparingTo("3");
        assertThat(result.computed().text()).isEqualTo("КП1 5 ×0,5 + КП2 на (0) ×0,5 = 2,5 → 3");
    }

    @Test
    void anAllZeroFinalStaysInsideTheScale() {
        Result result = FinalCalculator.compute(book(Control.EXAM, FinalFormula.DEFAULT, GradeScale.FIVE),
                student(Map.of(KP1, new KpValue(null, false, true), KP2, new KpValue(null, false, true)), ZERO_MARK,
                        null));

        assertThat(result.value()).isEqualByComparingTo("1");
        assertThat(result.passed()).isFalse();
        assertThat(FinalCalculator.debtReason(Control.EXAM, result)).isEqualTo(JournalDebts.Reason.UNSATISFACTORY);
    }

    @Test
    void tooFewGradesInAPeriodLeavesTheFinalIncomplete() {
        Map<UUID, KpValue> kps = new HashMap<>(kps("5", null));
        kps.put(KP2, new KpValue(null, true, false));
        Result result = FinalCalculator.compute(book(Control.NONE, FinalFormula.DEFAULT, GradeScale.FIVE),
                student(kps, null, null));

        assertThat(result.status()).isEqualTo(Status.INCOMPLETE);
        assertThat(result.computed().missing().getFirst().note())
                .isEqualTo(WeightedAverageCalculator.Note.TOO_FEW_GRADES);
    }

    @Test
    void creditShowsCreditedOrNot() {
        Book credit = book(Control.CREDIT, FinalFormula.DEFAULT, GradeScale.TWELVE);

        Result passed = FinalCalculator.compute(credit, student(kps("4", "5"), null, null));
        assertThat(passed.display()).isEqualTo("зар");
        assertThat(passed.value()).isEqualByComparingTo("5");
        assertThat(FinalCalculator.debtReason(Control.CREDIT, passed)).isNull();

        Result failed = FinalCalculator.compute(credit, student(kps("3", "3"), null, null));
        assertThat(failed.display()).isEqualTo("нз");
        assertThat(failed.passed()).isFalse();
        assertThat(FinalCalculator.debtReason(Control.CREDIT, failed)).isEqualTo(JournalDebts.Reason.NOT_CREDITED);
    }

    @Test
    void aGradeInTheFinalColumnOverridesTheFormula() {
        Result result = FinalCalculator.compute(book(Control.NONE, FinalFormula.DEFAULT, GradeScale.FIVE),
                student(kps("5", "5"), null, new Cell(3, null, null, "Курсова не захищена")));

        assertThat(result.status()).isEqualTo(Status.OVERRIDDEN);
        assertThat(result.value()).isEqualByComparingTo("3");
        assertThat(result.reason()).isEqualTo("Курсова не захищена");
        assertThat(result.computed().value()).isEqualByComparingTo("5");
    }

    @Test
    void notCertifiedInTheFinalColumnOpensANotCertifiedDebt() {
        Result result = FinalCalculator.compute(book(Control.EXAM, FinalFormula.DEFAULT, GradeScale.FIVE),
                student(kps("5", "5"), null, ZERO_MARK));

        assertThat(result.status()).isEqualTo(Status.NOT_CERTIFIED);
        assertThat(result.value()).isNull();
        assertThat(result.display()).isEqualTo("на");
        assertThat(FinalCalculator.debtReason(Control.EXAM, result)).isEqualTo(JournalDebts.Reason.NOT_CERTIFIED);
        assertThat(FinalCalculator.debtReason(Control.NONE, result)).isNull();
    }

    @Test
    void aLiquidatingRetakeWinsOverEverything() {
        Student retaken = new Student(kps("2", "2"), new Cell(2, null, null, null), null,
                new Cell(2, null, null, "Підсумок"), new Retake(4, LocalDate.of(2027, 1, 20), 2));
        Result result = FinalCalculator.compute(book(Control.EXAM, FinalFormula.DEFAULT, GradeScale.FIVE), retaken);

        assertThat(result.status()).isEqualTo(Status.RETAKEN);
        assertThat(result.value()).isEqualByComparingTo("4");
        assertThat(result.reason()).isEqualTo("Перескладання 20.01.2027: 4 (було 2)");
        assertThat(FinalCalculator.debtReason(Control.EXAM, result)).isNull();
    }

    @Test
    void unsatisfactoryExamFinalOpensADebtButNoControlOpensNone() {
        Result result = FinalCalculator.compute(book(Control.EXAM, FinalFormula.DEFAULT, GradeScale.FIVE),
                student(kps("2", "3"), new Cell(2, null, null, null), null));

        assertThat(result.value()).isEqualByComparingTo("2");
        assertThat(FinalCalculator.debtReason(Control.EXAM, result)).isEqualTo(JournalDebts.Reason.UNSATISFACTORY);
        assertThat(FinalCalculator.debtReason(Control.NONE, result)).isNull();
    }

    @Test
    void passesAboveTheUnsatisfactoryMaximumOfEachScale() {
        assertThat(FinalCalculator.passes(2, GradeScale.FIVE)).isFalse();
        assertThat(FinalCalculator.passes(3, GradeScale.FIVE)).isTrue();
        assertThat(FinalCalculator.passes(3, GradeScale.TWELVE)).isFalse();
        assertThat(FinalCalculator.passes(4, GradeScale.TWELVE)).isTrue();
        assertThat(FinalCalculator.passes(59, GradeScale.HUNDRED)).isFalse();
        assertThat(FinalCalculator.passes(60, GradeScale.HUNDRED)).isTrue();
    }

    private static Book book(Control control, FinalFormula formula, GradeScale scale) {
        return new Book(control, formula, scale, KPS, control == Control.EXAM ? EXAM : null);
    }

    private static FinalFormula formula(FinalPreset preset, Map<Integer, BigDecimal> weights, String examWeight,
                                        Rounding rounding) {
        return new FinalFormula(FormulaScope.GRADEBOOK, preset, weights, new BigDecimal(examWeight), rounding, null,
                0, null, null, null);
    }

    private static Map<UUID, KpValue> kps(String first, String second) {
        Map<UUID, KpValue> values = new HashMap<>();
        if (first != null) {
            values.put(KP1, new KpValue(new BigDecimal(first), false, false));
        }
        if (second != null) {
            values.put(KP2, new KpValue(new BigDecimal(second), false, false));
        }
        return values;
    }

    private static Student student(Map<UUID, KpValue> kps, Cell exam, Cell finalCell) {
        return new Student(kps, exam, null, finalCell, null);
    }
}
