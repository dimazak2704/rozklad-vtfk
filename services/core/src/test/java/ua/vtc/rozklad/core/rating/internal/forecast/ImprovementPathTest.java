package ua.vtc.rozklad.core.rating.internal.forecast;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.List;
import java.util.Random;
import java.util.UUID;
import org.junit.jupiter.api.RepeatedTest;
import org.junit.jupiter.api.Test;
import ua.vtc.rozklad.core.contingent.Funding;
import ua.vtc.rozklad.core.journal.GradeScale;
import ua.vtc.rozklad.core.journal.RatingConversion;
import ua.vtc.rozklad.core.rating.RatingCalculator;
import ua.vtc.rozklad.core.rating.RatingCandidate;
import ua.vtc.rozklad.core.rating.RatingCandidate.Kind;
import ua.vtc.rozklad.core.rating.RatingCandidate.Outcome;
import ua.vtc.rozklad.core.rating.RatingResult.Exclusion;
import ua.vtc.rozklad.core.rating.RatingScheme;
import ua.vtc.rozklad.core.rating.internal.forecast.ImprovementPath.Path;
import ua.vtc.rozklad.core.rating.internal.forecast.ImprovementPath.Step;

/**
 * {@link ImprovementPath}: heaviest coefficients first, unsatisfactory grades lifted first, 12-point grades jump to
 * the next band, blockers a grade cannot fix, an unreachable target, and (randomised) the steps always reach a
 * reachable target and agree with {@link RatingCalculator}.
 */
class ImprovementPathTest {

    private static final RatingScheme SCHEME = RatingScheme.DEFAULT;
    private static final RatingConversion CONVERSION = RatingConversion.DEFAULT;
    private static final UUID STUDENT = UUID.fromString("00000000-0000-4000-8000-000000000001");
    private static final UUID HEAVY = UUID.fromString("d0000000-0000-4000-8000-000000000001");
    private static final UUID LIGHT = UUID.fromString("d0000000-0000-4000-8000-000000000002");
    private static final UUID TWELVE = UUID.fromString("d0000000-0000-4000-8000-000000000003");

    @Test
    void theHeaviestCoefficientIsRaisedFirst() {
        RatingCandidate candidate = candidate(List.of(
                Outcome.grade(HEAVY, new BigDecimal("0.6"), 4, GradeScale.FIVE),
                Outcome.grade(LIGHT, new BigDecimal("0.4"), 3, GradeScale.FIVE)), BigDecimal.ZERO);
        // зараз (4×0,6 + 3×0,4)/1 = 3,6 → 64,8; один крок у важкій: (5×0,6 + 3×0,4) = 4,2 → 75,6
        Path path = ImprovementPath.find(SCHEME, CONVERSION, candidate, new BigDecimal("75"));

        assertThat(path.reachable()).isTrue();
        assertThat(path.steps()).containsExactly(new Step(HEAVY, GradeScale.FIVE, 4, 5));
        assertThat(path.after().total()).isEqualByComparingTo("75.6");
        assertThat(path.admitted()).isTrue();
        assertThat(path.blockers()).isEmpty();
    }

    @Test
    void anUnsatisfactoryGradeIsLiftedFirstEvenWhenTheScoreIsAlreadyHighEnough() {
        RatingCandidate candidate = candidate(List.of(
                Outcome.grade(HEAVY, BigDecimal.ONE, 5, GradeScale.FIVE),
                Outcome.grade(LIGHT, BigDecimal.ONE, 2, GradeScale.FIVE)), new BigDecimal("10"));

        Path path = ImprovementPath.find(SCHEME, CONVERSION, candidate, new BigDecimal("50"));

        assertThat(path.steps()).containsExactly(new Step(LIGHT, GradeScale.FIVE, 2, 3));
        assertThat(path.admitted()).isTrue();
        assertThat(path.reachable()).isTrue();
    }

    @Test
    void aTwelvePointGradeJumpsToTheFirstGradeOfTheNextBand() {
        RatingCandidate candidate = candidate(List.of(
                Outcome.grade(TWELVE, BigDecimal.ONE, 5, GradeScale.TWELVE)), BigDecimal.ZERO);

        Path path = ImprovementPath.find(SCHEME, CONVERSION, candidate, new BigDecimal("90"));

        // 5 (4–6 → 3) → 10 (10–12 → 5) кроками 7 і 10
        assertThat(path.steps()).containsExactly(new Step(TWELVE, GradeScale.TWELVE, 5, 10));
        assertThat(path.after().total()).isEqualByComparingTo("90");
    }

    @Test
    void blockersAGradeCannotFixAreListedAndATooHighTargetIsUnreachable() {
        RatingCandidate candidate = new RatingCandidate(STUDENT, Funding.CONTRACT, List.of(
                Outcome.grade(HEAVY, BigDecimal.ONE, 4, GradeScale.FIVE),
                Outcome.of(LIGHT, BigDecimal.ONE, Kind.NOT_CERTIFIED),
                Outcome.of(TWELVE, BigDecimal.ONE, Kind.MISSING)), BigDecimal.ZERO);

        Path path = ImprovementPath.find(SCHEME, CONVERSION, candidate, new BigDecimal("100"));

        assertThat(path.reachable()).isFalse();
        assertThat(path.admitted()).isFalse();
        assertThat(path.blockers()).containsExactlyInAnyOrder(Exclusion.FUNDING, Exclusion.NOT_CERTIFIED,
                Exclusion.MISSING);
        // піднято все, що можна: 4 → 5; «на» лишається нулем у знаменнику
        assertThat(path.steps()).containsExactly(new Step(HEAVY, GradeScale.FIVE, 4, 5));
        assertThat(path.after().total()).isEqualByComparingTo("45");
    }

    @Test
    void aTargetAlreadyReachedNeedsNoSteps() {
        RatingCandidate candidate = candidate(List.of(Outcome.grade(HEAVY, BigDecimal.ONE, 5, GradeScale.FIVE)),
                BigDecimal.ZERO);

        Path path = ImprovementPath.find(SCHEME, CONVERSION, candidate, new BigDecimal("80"));

        assertThat(path.steps()).isEmpty();
        assertThat(path.reachable()).isTrue();
        assertThatThrownBy(() -> ImprovementPath.find(SCHEME, CONVERSION, candidate, new BigDecimal("-1")))
                .isInstanceOf(IllegalArgumentException.class);
    }

    @RepeatedTest(50)
    void theStepsReachEveryReachableTargetAndAgreeWithTheCalculator() {
        Random random = new Random();
        List<Outcome> outcomes = new ArrayList<>();
        int count = 1 + random.nextInt(8);
        for (int i = 0; i < count; i++) {
            GradeScale scale = GradeScale.values()[random.nextInt(GradeScale.values().length)];
            int grade = scale.min() + random.nextInt(scale.max() - scale.min() + 1);
            BigDecimal coefficient = BigDecimal.valueOf(1 + random.nextInt(10)).movePointLeft(1);
            outcomes.add(Outcome.grade(new UUID(1, i), coefficient, grade, scale));
        }
        RatingCandidate candidate = candidate(outcomes, BigDecimal.valueOf(random.nextInt(15)));
        BigDecimal target = BigDecimal.valueOf(random.nextInt(101));

        Path path = ImprovementPath.find(SCHEME, CONVERSION, candidate, target);

        List<Outcome> raised = new ArrayList<>(outcomes);
        for (Step step : path.steps()) {
            for (int i = 0; i < raised.size(); i++) {
                Outcome outcome = raised.get(i);
                if (outcome.disciplineId().equals(step.disciplineId())) {
                    assertThat(step.fromGrade()).isEqualTo(outcome.grade());
                    assertThat(step.toGrade()).isGreaterThan(outcome.grade());
                    raised.set(i, Outcome.grade(outcome.disciplineId(), outcome.coefficient(), step.toGrade(),
                            outcome.scale()));
                }
            }
        }
        BigDecimal after = RatingCalculator.score(SCHEME, CONVERSION, candidate(raised, candidate.extraPoints()))
                .total();
        assertThat(after).isEqualByComparingTo(path.after().total());
        // усе на максимум: якщо навіть так ціль недосяжна, шлях має це сказати
        List<Outcome> best = outcomes.stream()
                .map(o -> Outcome.grade(o.disciplineId(), o.coefficient(), o.scale().max(), o.scale())).toList();
        boolean reachable = RatingCalculator.score(SCHEME, CONVERSION, candidate(best, candidate.extraPoints()))
                .total().compareTo(target) >= 0;
        assertThat(path.reachable()).isEqualTo(reachable);
        if (reachable) {
            assertThat(after).isGreaterThanOrEqualTo(target);
        }
    }

    private static RatingCandidate candidate(List<Outcome> outcomes, BigDecimal extra) {
        return new RatingCandidate(STUDENT, Funding.REGIONAL_ORDER, outcomes, extra);
    }
}
