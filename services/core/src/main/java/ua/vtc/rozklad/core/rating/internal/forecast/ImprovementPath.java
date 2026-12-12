package ua.vtc.rozklad.core.rating.internal.forecast;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.EnumSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import ua.vtc.rozklad.core.journal.GradeScale;
import ua.vtc.rozklad.core.journal.RatingConversion;
import ua.vtc.rozklad.core.rating.RatingCalculator;
import ua.vtc.rozklad.core.rating.RatingCandidate;
import ua.vtc.rozklad.core.rating.RatingCandidate.Kind;
import ua.vtc.rozklad.core.rating.RatingCandidate.Outcome;
import ua.vtc.rozklad.core.rating.RatingResult.Exclusion;
import ua.vtc.rozklad.core.rating.RatingResult.Score;
import ua.vtc.rozklad.core.rating.RatingScheme;

/**
 * «Найкоротший шлях до стипендії» (S-08): the fewest raises of the student's own grades that bring the rating score
 * to a target, with the student's data only. Each raise lifts one discipline to the next grade that counts more on
 * the five-point scale (for 12- and 100-point gradebooks: the first grade of the next band of the journal's table).
 * First every unsatisfactory grade is lifted to a satisfactory one when the scheme keeps such students out; then
 * raises go to the discipline with the largest coefficient (it adds the most per step), the lowest grade first among
 * equal coefficients, then by discipline id, until the score reaches the target. Exclusions a grade cannot fix
 * (funding, «на», «нз», a missing result) are listed as blockers. Every score comes from {@link RatingCalculator},
 * so the path always agrees with the forecast. Pure.
 */
public final class ImprovementPath {

    private static final int SATISFACTORY = GradeScale.FIVE.unsatisfactoryMax() + 1;
    private static final int FIVE_MAX = GradeScale.FIVE.max();
    private static final Set<Exclusion> FIXABLE = EnumSet.of(Exclusion.UNSATISFACTORY);

    private ImprovementPath() {
    }

    /**
     * @param target the rating score to reach (0 or more)
     * @throws IllegalArgumentException a negative target, or what {@link RatingCalculator#score} refuses
     */
    public static Path find(RatingScheme scheme, RatingConversion conversion, RatingCandidate candidate,
                            BigDecimal target) {
        Objects.requireNonNull(target, "target");
        if (target.signum() < 0) {
            throw new IllegalArgumentException("target must not be negative: " + target);
        }
        List<Outcome> outcomes = new ArrayList<>(candidate.outcomes());
        Map<UUID, Step> steps = new LinkedHashMap<>();
        if (scheme.admission().excludeUnsatisfactory()) {
            for (int i = 0; i < outcomes.size(); i++) {
                Outcome outcome = outcomes.get(i);
                if (outcome.kind() == Kind.GRADE
                        && conversion.toFivePoint(outcome.scale(), outcome.grade()) < SATISFACTORY) {
                    Optional<Outcome> raised = raise(conversion, outcome, SATISFACTORY);
                    if (raised.isPresent()) {
                        record(steps, outcome, raised.get());
                        outcomes.set(i, raised.get());
                    }
                }
            }
        }
        Score score = score(scheme, conversion, candidate, outcomes);
        // кожен крок піднімає п'ятибальну оцінку щонайменше на 1, тож кроків не більше 4 на дисципліну
        int budget = outcomes.size() * FIVE_MAX + 1;
        while (score.total().compareTo(target) < 0 && budget-- > 0) {
            int best = -1;
            for (int i = 0; i < outcomes.size(); i++) {
                Outcome outcome = outcomes.get(i);
                if (outcome.kind() != Kind.GRADE
                        || conversion.toFivePoint(outcome.scale(), outcome.grade()) >= FIVE_MAX) {
                    continue;
                }
                if (best < 0 || priority(conversion).compare(outcome, outcomes.get(best)) < 0) {
                    best = i;
                }
            }
            if (best < 0) {
                break;
            }
            Outcome current = outcomes.get(best);
            Outcome raised = raise(conversion, current,
                    conversion.toFivePoint(current.scale(), current.grade()) + 1).orElseThrow();
            record(steps, current, raised);
            outcomes.set(best, raised);
            score = score(scheme, conversion, candidate, outcomes);
        }
        List<Exclusion> blockers = score.exclusions().stream().filter(exclusion -> !FIXABLE.contains(exclusion))
                .toList();
        return new Path(target, score.total().compareTo(target) >= 0, score.admitted(), blockers, score,
                List.copyOf(steps.values()));
    }

    /** The largest coefficient first, then the lowest five-point grade, then the discipline id. */
    private static Comparator<Outcome> priority(RatingConversion conversion) {
        return Comparator.comparing(Outcome::coefficient, Comparator.reverseOrder())
                .thenComparingInt((Outcome outcome) -> conversion.toFivePoint(outcome.scale(), outcome.grade()))
                .thenComparing(Outcome::disciplineId);
    }

    /** The outcome lifted to the lowest grade of its scale that counts at least {@code fivePoint}. */
    private static Optional<Outcome> raise(RatingConversion conversion, Outcome outcome, int fivePoint) {
        GradeScale scale = outcome.scale();
        for (int grade = outcome.grade() + 1; grade <= scale.max(); grade++) {
            if (conversion.toFivePoint(scale, grade) >= fivePoint) {
                return Optional.of(Outcome.grade(outcome.disciplineId(), outcome.coefficient(), grade, scale));
            }
        }
        return Optional.empty();
    }

    private static void record(Map<UUID, Step> steps, Outcome from, Outcome to) {
        Step earlier = steps.get(from.disciplineId());
        int first = earlier == null ? from.grade() : earlier.fromGrade();
        steps.put(from.disciplineId(), new Step(from.disciplineId(), from.scale(), first, to.grade()));
    }

    private static Score score(RatingScheme scheme, RatingConversion conversion, RatingCandidate candidate,
                               List<Outcome> outcomes) {
        return RatingCalculator.score(scheme, conversion, new RatingCandidate(candidate.studentId(),
                candidate.funding(), outcomes, candidate.extraPoints()));
    }

    /**
     * @param reachable the score after the steps reaches the target
     * @param admitted  the student is admitted to the ranking after the steps
     * @param blockers  exclusions the steps cannot fix
     * @param after     the score after the steps
     * @param steps     one per raised discipline: its grade now and the grade to reach, in the order first raised
     */
    public record Path(BigDecimal target, boolean reachable, boolean admitted, List<Exclusion> blockers, Score after,
                       List<Step> steps) {
    }

    /** Raise the discipline from {@code fromGrade} to {@code toGrade}, both in its gradebook's scale. */
    public record Step(UUID disciplineId, GradeScale scale, int fromGrade, int toGrade) {
    }
}
