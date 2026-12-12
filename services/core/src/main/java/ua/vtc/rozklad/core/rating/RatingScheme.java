package ua.vtc.rozklad.core.rating;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import ua.vtc.rozklad.core.contingent.Funding;

/**
 * The college's rating formula as a setting (R-01, DEC-13), not code. Grades of every gradebook come in on the
 * five-point scale: a 12- or 100-point grade is first converted by the journal's table
 * ({@code JournalGradeScales.ratingConversion()}, OWNER-FEEDBACK D-F1), so the five-point maximum replaces the old
 * global {@code gradeScaleMax}.
 *
 * <pre>
 * average  = Σ(grade × coefficient) / Σ coefficient          (five-point, unrounded)
 * academic = average / 5 × academicMax                        (90 by default)
 * total    = min(academic + min(extra, extraCap), totalCap)   (10 and 100 by default)
 * </pre>
 *
 * <p>The academic part must be at least 90% of the highest reachable total (the Cabinet of Ministers' order on
 * scholarships); {@link #problems()} reports that and every other invalid value in Ukrainian.
 *
 * @param academicMax  points of the academic part for an average of 5
 * @param extraCap     extra points counted at most (the rest only breaks ties, {@link TieBreak#EXTRA_RAW})
 * @param totalCap     the rating score never exceeds it
 * @param notCertified how a discipline with «на» counts
 * @param credit       how a credit («зар»/«нз») counts
 * @param admission    who is admitted to the scholarship ranking
 * @param limits       how many admitted students get a scholarship
 * @param tieBreak     what orders equal totals, in order (the student id is the last, stable resort)
 * @param decimals     decimals shown in lists and documents; scores are compared unrounded
 */
public record RatingScheme(BigDecimal academicMax, BigDecimal extraCap, BigDecimal totalCap,
                           NotCertifiedPolicy notCertified, CreditPolicy credit, Admission admission, Limits limits,
                           List<TieBreak> tieBreak, Integer decimals) {

    /** The academic part must be at least this share of the reachable total. */
    public static final BigDecimal MIN_ACADEMIC_SHARE = new BigDecimal("0.9");

    /** The defaults of DEC-13 and the vision (90 + 10 = 100, «на» = 0, «зар» excluded, 40% with 10% inside). */
    public static final RatingScheme DEFAULT = new RatingScheme(new BigDecimal("90"), new BigDecimal("10"),
            new BigDecimal("100"), NotCertifiedPolicy.ZERO, CreditPolicy.EXCLUDE,
            new Admission(List.of(Funding.REGIONAL_ORDER), true, true, true),
            new Limits(new BigDecimal("40"), new BigDecimal("10"), true, LimitRounding.FLOOR, LimitBase.ELIGIBLE),
            List.of(TieBreak.ACADEMIC, TieBreak.EXTRA_RAW), 2);

    private static final BigDecimal THOUSAND = new BigDecimal("1000");
    private static final BigDecimal HUNDRED = new BigDecimal("100");
    private static final int MAX_DECIMALS = 4;

    public RatingScheme {
        tieBreak = tieBreak == null ? null : tieBreak.stream().toList();
    }

    /** The highest total a student can reach: {@code min(totalCap, academicMax + extraCap)}. */
    public BigDecimal reachableTotal() {
        return totalCap.min(academicMax.add(extraCap));
    }

    /**
     * Why the scheme cannot be used, field by field (fields are relative to the scheme: {@code academicMax},
     * {@code limits.specialPercent}); empty when it is valid.
     */
    public List<Problem> problems() {
        List<Problem> problems = new ArrayList<>();
        boolean amounts = amount(academicMax, "academicMax", false, problems)
                & amount(extraCap, "extraCap", true, problems)
                & amount(totalCap, "totalCap", false, problems);
        if (amounts) {
            if (totalCap.compareTo(academicMax) < 0) {
                problems.add(new Problem("totalCap", "Найвищий рейтинговий бал не може бути меншим за бал успішності."));
            } else if (academicMax.compareTo(reachableTotal().multiply(MIN_ACADEMIC_SHARE)) < 0) {
                BigDecimal share = academicMax.multiply(HUNDRED).divide(reachableTotal(), 1, RoundingMode.HALF_UP);
                problems.add(new Problem("academicMax", ("Успішність має становити щонайменше 90%% рейтингового "
                        + "бала, а зараз — %s%%. Збільште бал успішності або зменште додаткові бали.")
                        .formatted(share.stripTrailingZeros().toPlainString())));
            }
        }
        if (notCertified == null) {
            problems.add(new Problem("notCertified", "Оберіть, як рахувати «на»."));
        }
        if (credit == null) {
            problems.add(new Problem("credit", "Оберіть, як рахувати заліки («зар»)."));
        }
        admissionProblems(problems);
        limitProblems(problems);
        if (tieBreak == null || tieBreak.contains(null) || new HashSet<>(tieBreak).size() != tieBreak.size()) {
            problems.add(new Problem("tieBreak", "Правила рівних балів не мають повторюватися."));
        }
        if (decimals == null || decimals < 0 || decimals > MAX_DECIMALS) {
            problems.add(new Problem("decimals", "Знаків після коми — від 0 до %d.".formatted(MAX_DECIMALS)));
        }
        return List.copyOf(problems);
    }

    /** @throws IllegalArgumentException when {@link #problems()} is not empty */
    public RatingScheme requireValid() {
        List<Problem> problems = problems();
        if (!problems.isEmpty()) {
            throw new IllegalArgumentException("invalid rating scheme: " + problems);
        }
        return this;
    }

    /** Whether a student with this funding takes part in the scholarship ranking. */
    public boolean eligible(Funding funding) {
        return admission.fundings().contains(funding);
    }

    private void admissionProblems(List<Problem> problems) {
        if (admission == null) {
            problems.add(new Problem("admission", "Задайте правила допуску до рейтингу."));
            return;
        }
        if (admission.fundings() == null || admission.fundings().isEmpty() || admission.fundings().contains(null)) {
            problems.add(new Problem("admission.fundings", "Оберіть хоча б одне джерело фінансування."));
        } else if (Set.copyOf(admission.fundings()).size() != admission.fundings().size()) {
            problems.add(new Problem("admission.fundings", "Джерело фінансування вказано двічі."));
        }
    }

    private void limitProblems(List<Problem> problems) {
        if (limits == null) {
            problems.add(new Problem("limits", "Задайте ліміти стипендії."));
            return;
        }
        boolean percents = percent(limits.scholarshipPercent(), "limits.scholarshipPercent", problems)
                & percent(limits.specialPercent(), "limits.specialPercent", problems);
        if (percents && limits.specialInsideScholarship()
                && limits.specialPercent().compareTo(limits.scholarshipPercent()) > 0) {
            problems.add(new Problem("limits.specialPercent",
                    "Ліміт за особливі успіхи входить у загальний і не може бути більшим за нього."));
        }
        if (limits.rounding() == null) {
            problems.add(new Problem("limits.rounding", "Оберіть, як округлювати кількість місць."));
        }
        if (limits.base() == null) {
            problems.add(new Problem("limits.base", "Оберіть, від кого рахувати ліміти."));
        }
    }

    private static boolean amount(BigDecimal value, String field, boolean zeroAllowed, List<Problem> problems) {
        if (value == null || value.signum() < 0 || !zeroAllowed && value.signum() == 0
                || value.compareTo(THOUSAND) > 0 || value.stripTrailingZeros().scale() > 2) {
            problems.add(new Problem(field, "Бали — число від %s до 1000, не більше двох знаків після коми."
                    .formatted(zeroAllowed ? "0" : "0,01")));
            return false;
        }
        return true;
    }

    private static boolean percent(BigDecimal value, String field, List<Problem> problems) {
        if (value == null || value.signum() < 0 || value.compareTo(HUNDRED) > 0
                || value.stripTrailingZeros().scale() > 2) {
            problems.add(new Problem(field, "Відсоток — число від 0 до 100."));
            return false;
        }
        return true;
    }

    /** How a discipline with the «на» mark (not certified) counts. */
    public enum NotCertifiedPolicy {
        /** As 0, its coefficient stays in the denominator (the college's practice). */
        ZERO,
        /** Left out of the average together with its coefficient. */
        EXCLUDE
    }

    /** How a credit counts. */
    public enum CreditPolicy {
        /** «зар» and «нз» are left out of the average with their coefficients (DEC-13). */
        EXCLUDE,
        /** «зар» counts as 5, «нз» as 0, with the coefficient. */
        AS_MAX
    }

    /** Who stays out of the ranking. */
    public enum LimitBase {
        /** Limits are counted from every student whose funding is eligible (44 → 17 and 4 in the vision). */
        ELIGIBLE,
        /** Limits are counted from the admitted students only. */
        ADMITTED
    }

    /** How a share of students becomes a whole number of places. */
    public enum LimitRounding {
        FLOOR(RoundingMode.FLOOR),
        HALF_UP(RoundingMode.HALF_UP),
        CEIL(RoundingMode.CEILING);

        private final RoundingMode mode;

        LimitRounding(RoundingMode mode) {
            this.mode = mode;
        }

        public RoundingMode mode() {
            return mode;
        }
    }

    /** What orders students with equal totals, after the total itself. */
    public enum TieBreak {
        /** The higher academic part first. */
        ACADEMIC,
        /** More extra points first, counting those above the cap (the owner: «те, що вийшло за 10»). */
        EXTRA_RAW
    }

    /**
     * Admission to the scholarship ranking. Students outside it still get a score and an explanation.
     *
     * @param fundings              fundings that take part (regional order by default; contract students do not)
     * @param excludeNotCertified   a «на» in any discipline keeps the student out
     * @param excludeUnsatisfactory a grade of 2 or less on the five-point scale, or «нз», keeps the student out
     * @param excludeMissing        a discipline without a result keeps the student out
     */
    public record Admission(List<Funding> fundings, boolean excludeNotCertified, boolean excludeUnsatisfactory,
                            boolean excludeMissing) {

        public Admission {
            fundings = fundings == null ? null : fundings.stream().toList();
        }
    }

    /**
     * Scholarship limits (DEC-13): a share of the base, rounded to places.
     *
     * @param scholarshipPercent      share of the base that gets a scholarship (40)
     * @param specialPercent          share that gets the higher one for special achievements (10)
     * @param specialInsideScholarship the special places are part of the scholarship places (true: 4 of 17)
     */
    public record Limits(BigDecimal scholarshipPercent, BigDecimal specialPercent, boolean specialInsideScholarship,
                         LimitRounding rounding, LimitBase base) {
    }

    /** One invalid value: the field relative to the scheme and a Ukrainian message. */
    public record Problem(String field, String message) {
    }
}
