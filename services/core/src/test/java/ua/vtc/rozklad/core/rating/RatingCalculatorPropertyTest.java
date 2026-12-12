package ua.vtc.rozklad.core.rating;

import static org.assertj.core.api.Assertions.assertThat;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.List;
import java.util.Random;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import ua.vtc.rozklad.core.contingent.Funding;
import ua.vtc.rozklad.core.journal.GradeScale;
import ua.vtc.rozklad.core.journal.RatingConversion;
import ua.vtc.rozklad.core.rating.RatingCandidate.Kind;
import ua.vtc.rozklad.core.rating.RatingCandidate.Outcome;
import ua.vtc.rozklad.core.rating.RatingResult.Score;

/**
 * Properties of {@link RatingCalculator} over many random students (fixed seeds, so a failure repeats): raising one
 * grade never lowers the score, whatever the scale, the policies and the other results; scores stay within the
 * scheme's bounds.
 */
class RatingCalculatorPropertyTest {

    private static final int RUNS = 3000;
    private static final RatingConversion CONVERSION = RatingConversion.DEFAULT;
    private static final BigDecimal[] COEFFICIENTS = {new BigDecimal("0.4"), new BigDecimal("0.6"), BigDecimal.ONE,
            new BigDecimal("1.25"), new BigDecimal("0.125")};

    @Test
    void raisingAGradeNeverLowersTheScore() {
        Random random = new Random(20261212L);
        for (int run = 0; run < RUNS; run++) {
            RatingScheme scheme = scheme(random);
            List<Outcome> outcomes = outcomes(random);
            BigDecimal extra = BigDecimal.valueOf(random.nextInt(25));
            int index = gradeIndex(outcomes, random);
            if (index < 0) {
                continue;
            }
            Outcome before = outcomes.get(index);
            if (before.grade() == before.scale().max()) {
                continue;
            }
            int raised = before.grade() + 1 + random.nextInt(before.scale().max() - before.grade());
            List<Outcome> after = new ArrayList<>(outcomes);
            after.set(index, Outcome.grade(before.disciplineId(), before.coefficient(), raised, before.scale()));

            Score low = score(scheme, outcomes, extra);
            Score high = score(scheme, after, extra);

            assertThat(high.total()).as("run %d: %s → %d", run, before, raised)
                    .isGreaterThanOrEqualTo(low.total());
            assertThat(high.academic()).isGreaterThanOrEqualTo(low.academic());
            assertThat(high.exclusions()).isSubsetOf(low.exclusions());
        }
    }

    @Test
    void scoresStayWithinTheSchemeBounds() {
        Random random = new Random(42L);
        for (int run = 0; run < RUNS; run++) {
            RatingScheme scheme = scheme(random);
            Score score = score(scheme, outcomes(random), BigDecimal.valueOf(random.nextInt(30)));

            assertThat(score.academic()).isBetween(BigDecimal.ZERO, scheme.academicMax());
            assertThat(score.extraApplied()).isBetween(BigDecimal.ZERO, scheme.extraCap());
            assertThat(score.total()).isBetween(BigDecimal.ZERO, scheme.reachableTotal());
            if (score.average() != null) {
                assertThat(score.average()).isBetween(BigDecimal.ZERO, BigDecimal.valueOf(5));
            }
        }
    }

    private static Score score(RatingScheme scheme, List<Outcome> outcomes, BigDecimal extra) {
        return RatingCalculator.score(scheme, CONVERSION,
                new RatingCandidate(new UUID(0, 1), Funding.REGIONAL_ORDER, outcomes, extra));
    }

    private static RatingScheme scheme(Random random) {
        RatingScheme d = RatingScheme.DEFAULT;
        return new RatingScheme(d.academicMax(), d.extraCap(), d.totalCap(),
                RatingScheme.NotCertifiedPolicy.values()[random.nextInt(2)],
                RatingScheme.CreditPolicy.values()[random.nextInt(2)], d.admission(), d.limits(), d.tieBreak(),
                d.decimals());
    }

    private static List<Outcome> outcomes(Random random) {
        int count = 1 + random.nextInt(8);
        List<Outcome> outcomes = new ArrayList<>();
        for (int i = 0; i < count; i++) {
            UUID discipline = new UUID(1, i);
            BigDecimal coefficient = COEFFICIENTS[random.nextInt(COEFFICIENTS.length)];
            if (random.nextInt(5) == 0) {
                Kind kind = new Kind[]{Kind.NOT_CERTIFIED, Kind.CREDITED, Kind.NOT_CREDITED, Kind.MISSING}
                        [random.nextInt(4)];
                outcomes.add(Outcome.of(discipline, coefficient, kind));
            } else {
                GradeScale scale = GradeScale.values()[random.nextInt(GradeScale.values().length)];
                int grade = scale.min() + random.nextInt(scale.max() - scale.min() + 1);
                outcomes.add(Outcome.grade(discipline, coefficient, grade, scale));
            }
        }
        return outcomes;
    }

    private static int gradeIndex(List<Outcome> outcomes, Random random) {
        List<Integer> grades = new ArrayList<>();
        for (int i = 0; i < outcomes.size(); i++) {
            if (outcomes.get(i).kind() == Kind.GRADE) {
                grades.add(i);
            }
        }
        return grades.isEmpty() ? -1 : grades.get(random.nextInt(grades.size()));
    }
}
