package ua.vtc.rozklad.core.rating;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.EnumSet;
import java.util.HashSet;
import java.util.List;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import ua.vtc.rozklad.core.journal.GradeScale;
import ua.vtc.rozklad.core.journal.RatingConversion;
import ua.vtc.rozklad.core.rating.RatingCandidate.Outcome;
import ua.vtc.rozklad.core.rating.RatingResult.Allotment;
import ua.vtc.rozklad.core.rating.RatingResult.Exclusion;
import ua.vtc.rozklad.core.rating.RatingResult.Limits;
import ua.vtc.rozklad.core.rating.RatingResult.Note;
import ua.vtc.rozklad.core.rating.RatingResult.Row;
import ua.vtc.rozklad.core.rating.RatingResult.Score;
import ua.vtc.rozklad.core.rating.RatingResult.Term;

/**
 * The rating formula of {@link RatingScheme}, pure and deterministic (no I/O, no clock), with an explanation of
 * every score. Grades of 12- and 100-point gradebooks are converted to five points by the journal's
 * {@link RatingConversion} before they enter the average (OWNER-FEEDBACK D-F1).
 *
 * <p>Numbers are {@link BigDecimal}s: divisions keep {@value #PRECISION} decimals and nothing is rounded for
 * ranking (DEC-13); trailing zeros are stripped. The web's client calculator follows the same rules, fixed by
 * {@code testdata/rating-cases.json}.
 */
public final class RatingCalculator {

    /** Decimals kept by divisions. */
    public static final int PRECISION = 12;

    private static final BigDecimal FIVE = BigDecimal.valueOf(GradeScale.FIVE.max());
    private static final BigDecimal HUNDRED = BigDecimal.valueOf(100);
    private static final int UNSATISFACTORY = GradeScale.FIVE.unsatisfactoryMax();

    private RatingCalculator() {
    }

    /**
     * Scores every candidate, ranks the admitted ones and counts the scholarship places.
     *
     * @throws IllegalArgumentException an invalid scheme, a student listed twice or a discipline listed twice
     */
    public static RatingResult rank(RatingScheme scheme, RatingConversion conversion,
                                    List<RatingCandidate> candidates) {
        scheme.requireValid();
        Objects.requireNonNull(conversion, "conversion");
        Set<UUID> seen = new HashSet<>();
        List<Score> admitted = new ArrayList<>();
        List<Score> others = new ArrayList<>();
        int eligible = 0;
        for (RatingCandidate candidate : candidates) {
            if (!seen.add(candidate.studentId())) {
                throw new IllegalArgumentException("student listed twice: " + candidate.studentId());
            }
            if (scheme.eligible(candidate.funding())) {
                eligible++;
            }
            Score score = scoreValid(scheme, conversion, candidate);
            (score.admitted() ? admitted : others).add(score);
        }
        Comparator<Score> order = order(scheme);
        admitted.sort(order);
        others.sort(Comparator.comparing(Score::total, Comparator.reverseOrder())
                .thenComparing(Score::studentId));

        int base = scheme.limits().base() == RatingScheme.LimitBase.ELIGIBLE ? eligible : admitted.size();
        int scholarship = places(base, scheme.limits().scholarshipPercent(), scheme.limits().rounding());
        int special = places(base, scheme.limits().specialPercent(), scheme.limits().rounding());
        int specialLine = scheme.limits().specialInsideScholarship() ? Math.min(special, scholarship) : special;
        int scholarshipLine = scheme.limits().specialInsideScholarship() ? scholarship : special + scholarship;

        List<Row> rows = new ArrayList<>();
        Integer place = null;
        for (int i = 0; i < admitted.size(); i++) {
            boolean sameAsPrevious = i > 0 && equal(scheme, admitted.get(i - 1), admitted.get(i));
            boolean sameAsNext = i + 1 < admitted.size() && equal(scheme, admitted.get(i), admitted.get(i + 1));
            place = sameAsPrevious ? place : Integer.valueOf(i + 1);
            Allotment allotment = i < specialLine ? Allotment.SPECIAL
                    : i < scholarshipLine ? Allotment.REGULAR : Allotment.NONE;
            rows.add(new Row(admitted.get(i), place, sameAsPrevious || sameAsNext, allotment));
        }
        others.forEach(score -> rows.add(new Row(score, null, false, Allotment.NONE)));
        Limits limits = new Limits(base, scholarship, special, tieAt(scheme, admitted, scholarshipLine),
                tieAt(scheme, admitted, specialLine));
        return new RatingResult(limits, rows);
    }

    /**
     * The score of one student with its explanation.
     *
     * @throws IllegalArgumentException an invalid scheme or a discipline listed twice
     */
    public static Score score(RatingScheme scheme, RatingConversion conversion, RatingCandidate candidate) {
        scheme.requireValid();
        Objects.requireNonNull(conversion, "conversion");
        return scoreValid(scheme, conversion, candidate);
    }

    /** Places for a share of the base: {@code base × percent / 100}, rounded by the scheme. */
    public static int places(int base, BigDecimal percent, RatingScheme.LimitRounding rounding) {
        return BigDecimal.valueOf(base).multiply(percent).divide(HUNDRED, 0, rounding.mode()).intValueExact();
    }

    private static Score scoreValid(RatingScheme scheme, RatingConversion conversion, RatingCandidate candidate) {
        Set<UUID> disciplines = new HashSet<>();
        Set<Exclusion> exclusions = EnumSet.noneOf(Exclusion.class);
        if (!scheme.eligible(candidate.funding())) {
            exclusions.add(Exclusion.FUNDING);
        }
        RatingScheme.Admission admission = scheme.admission();
        BigDecimal weightedSum = BigDecimal.ZERO;
        BigDecimal coefficientSum = BigDecimal.ZERO;
        List<Term> terms = new ArrayList<>();
        for (Outcome outcome : candidate.outcomes()) {
            if (!disciplines.add(outcome.disciplineId())) {
                throw new IllegalArgumentException("discipline listed twice: " + outcome.disciplineId());
            }
            Term term = term(scheme, conversion, outcome);
            terms.add(term);
            if (term.counted()) {
                weightedSum = weightedSum.add(term.weighted());
                coefficientSum = coefficientSum.add(outcome.coefficient());
            }
            switch (outcome.kind()) {
                case GRADE -> {
                    if (conversion.toFivePoint(outcome.scale(), outcome.grade()) <= UNSATISFACTORY
                            && admission.excludeUnsatisfactory()) {
                        exclusions.add(Exclusion.UNSATISFACTORY);
                    }
                }
                case NOT_CERTIFIED -> {
                    if (admission.excludeNotCertified()) {
                        exclusions.add(Exclusion.NOT_CERTIFIED);
                    }
                }
                case NOT_CREDITED -> {
                    if (admission.excludeUnsatisfactory()) {
                        exclusions.add(Exclusion.UNSATISFACTORY);
                    }
                }
                case MISSING -> {
                    if (admission.excludeMissing()) {
                        exclusions.add(Exclusion.MISSING);
                    }
                }
                case CREDITED -> {
                    // «зар» never keeps a student out
                }
            }
        }
        BigDecimal average = null;
        BigDecimal academic = BigDecimal.ZERO;
        if (coefficientSum.signum() == 0) {
            exclusions.add(Exclusion.NO_GRADES);
        } else {
            average = weightedSum.divide(coefficientSum, PRECISION, RoundingMode.HALF_UP);
            academic = weightedSum.multiply(scheme.academicMax())
                    .divide(coefficientSum.multiply(FIVE), PRECISION, RoundingMode.HALF_UP);
        }
        BigDecimal extraApplied = candidate.extraPoints().min(scheme.extraCap());
        BigDecimal total = academic.add(extraApplied).min(scheme.totalCap());
        return new Score(candidate.studentId(), candidate.funding(), plain(weightedSum), plain(coefficientSum),
                average == null ? null : plain(average), plain(academic), plain(candidate.extraPoints()),
                plain(extraApplied), plain(total), terms, List.copyOf(exclusions));
    }

    private static Term term(RatingScheme scheme, RatingConversion conversion, Outcome outcome) {
        return switch (outcome.kind()) {
            case GRADE -> {
                int five = conversion.toFivePoint(outcome.scale(), outcome.grade());
                yield counted(outcome, BigDecimal.valueOf(five),
                        outcome.scale() == GradeScale.FIVE ? Note.GRADE : Note.CONVERTED);
            }
            case NOT_CERTIFIED -> scheme.notCertified() == RatingScheme.NotCertifiedPolicy.ZERO
                    ? counted(outcome, BigDecimal.ZERO, Note.NOT_CERTIFIED_ZERO)
                    : skipped(outcome, Note.NOT_CERTIFIED_EXCLUDED);
            case CREDITED -> scheme.credit() == RatingScheme.CreditPolicy.AS_MAX
                    ? counted(outcome, FIVE, Note.CREDITED_MAX)
                    : skipped(outcome, Note.CREDIT_EXCLUDED);
            case NOT_CREDITED -> scheme.credit() == RatingScheme.CreditPolicy.AS_MAX
                    ? counted(outcome, BigDecimal.ZERO, Note.NOT_CREDITED_ZERO)
                    : skipped(outcome, Note.CREDIT_EXCLUDED);
            case MISSING -> skipped(outcome, Note.MISSING);
        };
    }

    private static Term counted(Outcome outcome, BigDecimal fivePoint, Note note) {
        return new Term(outcome.disciplineId(), outcome.kind(), outcome.grade(), outcome.scale(), fivePoint,
                plain(outcome.coefficient()), plain(fivePoint.multiply(outcome.coefficient())), note);
    }

    private static Term skipped(Outcome outcome, Note note) {
        return new Term(outcome.disciplineId(), outcome.kind(), outcome.grade(), outcome.scale(), null,
                plain(outcome.coefficient()), null, note);
    }

    /** Total first, then the scheme's tie-break rules (higher first), then the student id. */
    private static Comparator<Score> order(RatingScheme scheme) {
        Comparator<Score> order = Comparator.comparing(Score::total, Comparator.reverseOrder());
        for (RatingScheme.TieBreak rule : scheme.tieBreak()) {
            order = order.thenComparing(score -> criterion(rule, score), Comparator.reverseOrder());
        }
        return order.thenComparing(Score::studentId);
    }

    private static boolean equal(RatingScheme scheme, Score a, Score b) {
        if (a.total().compareTo(b.total()) != 0) {
            return false;
        }
        for (RatingScheme.TieBreak rule : scheme.tieBreak()) {
            if (criterion(rule, a).compareTo(criterion(rule, b)) != 0) {
                return false;
            }
        }
        return true;
    }

    private static boolean tieAt(RatingScheme scheme, List<Score> admitted, int line) {
        return line > 0 && line < admitted.size() && equal(scheme, admitted.get(line - 1), admitted.get(line));
    }

    private static BigDecimal criterion(RatingScheme.TieBreak rule, Score score) {
        return switch (rule) {
            case ACADEMIC -> score.academic();
            case EXTRA_RAW -> score.extraRaw();
        };
    }

    /** Trailing zeros stripped, never an exponent above units (100, not 1E+2). */
    static BigDecimal plain(BigDecimal value) {
        BigDecimal stripped = value.stripTrailingZeros();
        return stripped.scale() < 0 ? stripped.setScale(0, RoundingMode.UNNECESSARY) : stripped;
    }
}
