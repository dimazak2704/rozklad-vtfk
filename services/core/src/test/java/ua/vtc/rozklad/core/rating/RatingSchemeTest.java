package ua.vtc.rozklad.core.rating;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.math.BigDecimal;
import java.util.Arrays;
import java.util.List;
import org.junit.jupiter.api.Test;
import ua.vtc.rozklad.core.contingent.Funding;
import ua.vtc.rozklad.core.rating.RatingScheme.Admission;
import ua.vtc.rozklad.core.rating.RatingScheme.LimitBase;
import ua.vtc.rozklad.core.rating.RatingScheme.LimitRounding;
import ua.vtc.rozklad.core.rating.RatingScheme.Limits;
import ua.vtc.rozklad.core.rating.RatingScheme.Problem;
import ua.vtc.rozklad.core.rating.RatingScheme.TieBreak;

/** The rules a rating formula must keep ({@link RatingScheme#problems()}), with Ukrainian messages. */
class RatingSchemeTest {

    private static final RatingScheme D = RatingScheme.DEFAULT;

    @Test
    void theDefaultIsValidAndKeepsTheAcademicShare() {
        assertThat(D.problems()).isEmpty();
        assertThat(D.reachableTotal()).isEqualByComparingTo("100");
        assertThat(D.eligible(Funding.REGIONAL_ORDER)).isTrue();
        assertThat(D.eligible(Funding.CONTRACT)).isFalse();
    }

    @Test
    void theAcademicPartMustBeAtLeastNinetyPercentOfTheReachableTotal() {
        List<Problem> problems = amounts("80", "20", "100").problems();

        assertThat(problems).extracting(Problem::field).containsExactly("academicMax");
        assertThat(problems.getFirst().message()).contains("щонайменше 90%").contains("80%");
        // the cap makes 95 + 10 reach only 100: 95% is enough
        assertThat(amounts("95", "10", "100").problems()).isEmpty();
        // without a reachable cap the share counts against 90 + 15 = 105: 85.7%
        assertThat(amounts("90", "15", "200").problems()).extracting(Problem::message)
                .singleElement().asString().contains("85,7%".replace(',', '.'));
        assertThat(amounts("90", "0", "90").problems()).isEmpty();
    }

    @Test
    void amountsMustBePositiveWithTwoDecimalsAndTheCapNotBelowTheAcademicPart() {
        assertThat(amounts("0", "10", "100").problems()).extracting(Problem::field).contains("academicMax");
        assertThat(amounts("90", "-1", "100").problems()).extracting(Problem::field).containsExactly("extraCap");
        assertThat(amounts("90.001", "10", "100").problems()).extracting(Problem::field).contains("academicMax");
        assertThat(amounts("90", "10", "1001").problems()).extracting(Problem::field).contains("totalCap");
        assertThat(amounts("90", "10", "80").problems()).extracting(Problem::field).containsExactly("totalCap");
        assertThat(amounts(null, null, null).problems()).extracting(Problem::field)
                .containsExactly("academicMax", "extraCap", "totalCap");
    }

    @Test
    void limitsArePercentsAndTheSpecialOneFitsInside() {
        assertThat(limits(new Limits(new BigDecimal("101"), BigDecimal.TEN, true, LimitRounding.FLOOR,
                LimitBase.ELIGIBLE)).problems()).extracting(Problem::field)
                .containsExactly("limits.scholarshipPercent");
        assertThat(limits(new Limits(BigDecimal.TEN, new BigDecimal("40"), true, LimitRounding.FLOOR,
                LimitBase.ELIGIBLE)).problems()).extracting(Problem::field).containsExactly("limits.specialPercent");
        assertThat(limits(new Limits(BigDecimal.TEN, new BigDecimal("40"), false, LimitRounding.FLOOR,
                LimitBase.ELIGIBLE)).problems()).isEmpty();
        assertThat(limits(new Limits(null, null, true, null, null)).problems()).extracting(Problem::field)
                .containsExactly("limits.scholarshipPercent", "limits.specialPercent", "limits.rounding",
                        "limits.base");
        assertThat(limits(null).problems()).extracting(Problem::field).containsExactly("limits");
    }

    @Test
    void policiesAdmissionTieBreakAndDecimalsAreRequired() {
        RatingScheme scheme = new RatingScheme(D.academicMax(), D.extraCap(), D.totalCap(), null, null,
                new Admission(List.of(), true, true, true), D.limits(),
                List.of(TieBreak.ACADEMIC, TieBreak.ACADEMIC), 5);

        assertThat(scheme.problems()).extracting(Problem::field).containsExactly("notCertified", "credit",
                "admission.fundings", "tieBreak", "decimals");
        assertThat(admission(new Admission(List.of(Funding.CONTRACT, Funding.CONTRACT), true, true, true))
                .problems()).extracting(Problem::message).containsExactly("Джерело фінансування вказано двічі.");
        assertThat(admission(new Admission(Arrays.asList(Funding.CONTRACT, null), true, true, true)).problems())
                .extracting(Problem::field).containsExactly("admission.fundings");
        assertThat(admission(null).problems()).extracting(Problem::field).containsExactly("admission");
        RatingScheme noTieBreak = new RatingScheme(D.academicMax(), D.extraCap(), D.totalCap(), D.notCertified(),
                D.credit(), D.admission(), D.limits(), null, null);
        assertThat(noTieBreak.problems()).extracting(Problem::field).containsExactly("tieBreak", "decimals");
    }

    @Test
    void requireValidNamesTheProblems() {
        assertThat(D.requireValid()).isSameAs(D);
        assertThatThrownBy(() -> amounts("80", "20", "100").requireValid())
                .isInstanceOf(IllegalArgumentException.class).hasMessageContaining("academicMax");
    }

    private static RatingScheme amounts(String academic, String extra, String total) {
        return new RatingScheme(academic == null ? null : new BigDecimal(academic),
                extra == null ? null : new BigDecimal(extra), total == null ? null : new BigDecimal(total),
                D.notCertified(), D.credit(), D.admission(), D.limits(), D.tieBreak(), D.decimals());
    }

    private static RatingScheme limits(Limits limits) {
        return new RatingScheme(D.academicMax(), D.extraCap(), D.totalCap(), D.notCertified(), D.credit(),
                D.admission(), limits, D.tieBreak(), D.decimals());
    }

    private static RatingScheme admission(Admission admission) {
        return new RatingScheme(D.academicMax(), D.extraCap(), D.totalCap(), D.notCertified(), D.credit(),
                admission, D.limits(), D.tieBreak(), D.decimals());
    }
}
