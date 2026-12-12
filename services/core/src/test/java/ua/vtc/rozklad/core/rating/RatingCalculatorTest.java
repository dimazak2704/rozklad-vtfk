package ua.vtc.rozklad.core.rating;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.stream.Stream;
import java.util.stream.StreamSupport;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.MethodSource;
import tools.jackson.databind.JsonNode;
import ua.vtc.rozklad.core.contingent.Funding;
import ua.vtc.rozklad.core.journal.GradeScale;
import ua.vtc.rozklad.core.journal.RatingConversion;
import ua.vtc.rozklad.core.rating.RatingCandidate.Kind;
import ua.vtc.rozklad.core.rating.RatingCandidate.Outcome;
import ua.vtc.rozklad.core.rating.RatingResult.Allotment;
import ua.vtc.rozklad.core.rating.RatingResult.Exclusion;
import ua.vtc.rozklad.core.rating.RatingResult.Note;
import ua.vtc.rozklad.core.rating.RatingResult.Row;
import ua.vtc.rozklad.core.rating.RatingResult.Score;
import ua.vtc.rozklad.core.rating.RatingResult.Term;

/**
 * {@link RatingCalculator} against the shared fixture {@code testdata/rating-cases.json} (vision example, «на»,
 * caps, 12-point conversion, credits, admission, 44 → 4/17), plus the explanation, unrounded numbers and the edges
 * the fixture does not carry.
 */
class RatingCalculatorTest {

    private static final RatingConversion CONVERSION = RatingConversion.DEFAULT;
    private static final UUID D1 = UUID.fromString("d0000000-0000-4000-8000-000000000001");
    private static final UUID D2 = UUID.fromString("d0000000-0000-4000-8000-000000000002");
    private static final UUID D3 = UUID.fromString("d0000000-0000-4000-8000-000000000003");

    @ParameterizedTest(name = "{0}")
    @MethodSource("fixtureCases")
    void ranksAsTheSharedFixtureSays(String name, JsonNode schemeOverrides, JsonNode students, JsonNode expected) {
        RatingResult result = RatingCalculator.rank(RatingCasesFixture.scheme(schemeOverrides),
                RatingCasesFixture.conversion(), RatingCasesFixture.candidates(students));

        JsonNode limits = expected.get("limits");
        assertThat(result.limits()).isEqualTo(new RatingResult.Limits(limits.get("base").asInt(),
                limits.get("scholarship").asInt(), limits.get("special").asInt(),
                limits.get("tieAtScholarshipLine").asBoolean(), limits.get("tieAtSpecialLine").asBoolean()));
        List<JsonNode> rows = StreamSupport.stream(expected.get("rows").spliterator(), false).toList();
        assertThat(result.rows()).hasSameSizeAs(rows);
        for (int i = 0; i < rows.size(); i++) {
            JsonNode want = rows.get(i);
            Row row = result.rows().get(i);
            Score score = row.score();
            String at = name + " row " + i;
            assertThat(score.studentId()).as(at).isEqualTo(UUID.fromString(want.get("id").asString()));
            assertThat(display(score.average())).as(at + " average").isEqualTo(text(want.get("average")));
            assertThat(display(score.academic())).as(at + " academic").isEqualTo(want.get("academic").asString());
            assertThat(display(score.extraApplied())).as(at + " extra").isEqualTo(want.get("extraApplied").asString());
            assertThat(display(score.total())).as(at + " total").isEqualTo(want.get("total").asString());
            assertThat(row.place()).as(at + " place")
                    .isEqualTo(want.get("place").isNull() ? null : want.get("place").asInt());
            assertThat(row.tied()).as(at + " tied").isEqualTo(want.get("tied").asBoolean());
            assertThat(row.allotment()).as(at + " allotment")
                    .isEqualTo(Allotment.valueOf(want.get("allotment").asString()));
            assertThat(score.exclusions()).as(at + " exclusions").containsExactlyElementsOf(
                    StreamSupport.stream(want.get("exclusions").spliterator(), false)
                            .map(node -> Exclusion.valueOf(node.asString())).toList());
        }
    }

    @ParameterizedTest(name = "{0}")
    @MethodSource("fixtureLimits")
    void countsPlacesAsTheSharedFixtureSays(String name, JsonNode limit) {
        RatingScheme.LimitRounding rounding = RatingScheme.LimitRounding.valueOf(limit.get("rounding").asString());
        int base = limit.get("base").asInt();

        assertThat(RatingCalculator.places(base, new BigDecimal(limit.get("scholarshipPercent").asString()), rounding))
                .isEqualTo(limit.get("scholarship").asInt());
        assertThat(RatingCalculator.places(base, new BigDecimal(limit.get("specialPercent").asString()), rounding))
                .isEqualTo(limit.get("special").asInt());
    }

    @Test
    void theFixtureDefaultsAreTheSchemeDefaultsAndTheJournalDefaultTable() {
        assertThat(RatingCasesFixture.scheme(null)).usingRecursiveComparison()
                .withComparatorForType(BigDecimal::compareTo, BigDecimal.class)
                .isEqualTo(RatingScheme.DEFAULT);
        assertThat(RatingCasesFixture.conversion()).isEqualTo(RatingConversion.DEFAULT);
        assertThat(RatingCasesFixture.root().get("cases").size()).isGreaterThanOrEqualTo(9);
    }

    @Test
    void explainsEveryDisciplineOfTheScore() {
        Score score = RatingCalculator.score(RatingScheme.DEFAULT, CONVERSION, new RatingCandidate(
                UUID.randomUUID(), Funding.REGIONAL_ORDER, List.of(
                Outcome.grade(D1, new BigDecimal("0.6"), 10, GradeScale.TWELVE),
                Outcome.of(D2, new BigDecimal("0.4"), Kind.NOT_CERTIFIED),
                Outcome.of(D3, BigDecimal.ONE, Kind.CREDITED)), new BigDecimal("2.5")));

        assertThat(score.terms()).extracting(Term::note)
                .containsExactly(Note.CONVERTED, Note.NOT_CERTIFIED_ZERO, Note.CREDIT_EXCLUDED);
        Term converted = score.terms().getFirst();
        assertThat(converted.grade()).isEqualTo(10);
        assertThat(converted.scale()).isEqualTo(GradeScale.TWELVE);
        assertThat(converted.fivePoint()).isEqualByComparingTo("5");
        assertThat(converted.weighted()).isEqualByComparingTo("3");
        assertThat(score.terms().get(1).weighted()).isEqualByComparingTo("0");
        assertThat(score.terms().get(2).counted()).isFalse();
        assertThat(score.weightedSum()).isEqualByComparingTo("3");
        assertThat(score.coefficientSum()).isEqualByComparingTo("1");
        assertThat(score.academic()).isEqualByComparingTo("54");
        assertThat(score.extraApplied()).isEqualByComparingTo("2.5");
        assertThat(score.total()).isEqualByComparingTo("56.5");
        assertThat(score.exclusions()).containsExactly(Exclusion.NOT_CERTIFIED);
        assertThat(score.admitted()).isFalse();
    }

    @Test
    void scoresAreNotRoundedBeforeRanking() {
        Score third = score(List.of(grade(D1, 5), grade(D2, 4), grade(D3, 4)), BigDecimal.ZERO);

        assertThat(third.average()).isEqualTo(new BigDecimal("4.333333333333"));
        assertThat(third.academic()).isEqualTo(new BigDecimal("78"));
        assertThat(third.total().toPlainString()).isEqualTo("78");

        Score uneven = score(List.of(Outcome.grade(D1, new BigDecimal("0.7"), 5, GradeScale.FIVE),
                Outcome.grade(D2, new BigDecimal("0.6"), 4, GradeScale.FIVE)), BigDecimal.ZERO);
        // 5.9 / 1.3 / 5 × 90 = 81.6923076923…
        assertThat(uneven.academic()).isEqualTo(new BigDecimal("81.692307692308"));
    }

    @Test
    void specialPlacesOutsideTheScholarshipLimitComeOnTop() {
        RatingScheme scheme = withLimits(new RatingScheme.Limits(new BigDecimal("40"), new BigDecimal("20"), false,
                RatingScheme.LimitRounding.FLOOR, RatingScheme.LimitBase.ELIGIBLE));
        List<RatingCandidate> candidates = new ArrayList<>();
        for (int i = 0; i < 10; i++) {
            candidates.add(candidate(i, List.of(grade(D1, 5)), BigDecimal.valueOf(i)));
        }

        RatingResult result = RatingCalculator.rank(scheme, CONVERSION, candidates);

        assertThat(result.limits().scholarship()).isEqualTo(4);
        assertThat(result.limits().special()).isEqualTo(2);
        assertThat(result.rows()).extracting(Row::allotment).containsExactly(Allotment.SPECIAL, Allotment.SPECIAL,
                Allotment.REGULAR, Allotment.REGULAR, Allotment.REGULAR, Allotment.REGULAR, Allotment.NONE,
                Allotment.NONE, Allotment.NONE, Allotment.NONE);
        assertThat(result.rows()).extracting(row -> row.score().extraRaw().intValue())
                .containsExactly(9, 8, 7, 6, 5, 4, 3, 2, 1, 0);
    }

    @Test
    void specialPlacesInsideTheLimitAndATieOnTheSpecialLine() {
        List<RatingCandidate> candidates = new ArrayList<>();
        for (int i = 0; i < 20; i++) {
            candidates.add(candidate(i, List.of(grade(D1, i < 3 ? 5 : 4)), BigDecimal.ZERO));
        }

        RatingResult result = RatingCalculator.rank(RatingScheme.DEFAULT, CONVERSION, candidates);

        assertThat(result.limits()).isEqualTo(new RatingResult.Limits(20, 8, 2, true, true));
        assertThat(result.rows()).extracting(Row::allotment).startsWith(Allotment.SPECIAL, Allotment.SPECIAL,
                Allotment.REGULAR);
        assertThat(result.rows().subList(0, 3)).allMatch(row -> row.place() == 1 && row.tied());
        assertThat(result.rows().get(3).place()).isEqualTo(4);
    }

    @Test
    void withoutTieBreakRulesEqualTotalsShareThePlace() {
        RatingScheme scheme = new RatingScheme(new BigDecimal("90"), new BigDecimal("10"), new BigDecimal("100"),
                RatingScheme.NotCertifiedPolicy.ZERO, RatingScheme.CreditPolicy.EXCLUDE,
                RatingScheme.DEFAULT.admission(), RatingScheme.DEFAULT.limits(), List.of(), 2);
        RatingResult result = RatingCalculator.rank(scheme, CONVERSION, List.of(
                candidate(1, List.of(grade(D1, 5)), new BigDecimal("15")),
                candidate(2, List.of(grade(D1, 5)), new BigDecimal("10"))));

        assertThat(result.rows()).extracting(Row::place).containsExactly(1, 1);
        assertThat(result.rows()).allMatch(Row::tied);
    }

    @Test
    void refusesWhatItCannotRank() {
        RatingCandidate one = candidate(1, List.of(grade(D1, 5)), BigDecimal.ZERO);
        assertThatThrownBy(() -> RatingCalculator.rank(RatingScheme.DEFAULT, CONVERSION, List.of(one, one)))
                .isInstanceOf(IllegalArgumentException.class).hasMessageContaining("student listed twice");
        assertThatThrownBy(() -> score(List.of(grade(D1, 5), grade(D1, 4)), BigDecimal.ZERO))
                .isInstanceOf(IllegalArgumentException.class).hasMessageContaining("discipline listed twice");
        RatingScheme invalid = withLimits(new RatingScheme.Limits(new BigDecimal("140"), BigDecimal.TEN, true,
                RatingScheme.LimitRounding.FLOOR, RatingScheme.LimitBase.ELIGIBLE));
        assertThatThrownBy(() -> RatingCalculator.rank(invalid, CONVERSION, List.of(one)))
                .isInstanceOf(IllegalArgumentException.class).hasMessageContaining("invalid rating scheme");
        assertThatThrownBy(() -> Outcome.grade(D1, BigDecimal.ONE, 7, GradeScale.FIVE))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> Outcome.grade(D1, BigDecimal.ZERO, 5, GradeScale.FIVE))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> new Outcome(D1, BigDecimal.ONE, Kind.CREDITED, 5, GradeScale.FIVE))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> new RatingCandidate(UUID.randomUUID(), Funding.REGIONAL_ORDER, List.of(),
                new BigDecimal("-1"))).isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    void anEmptyCohortHasNoPlaces() {
        RatingResult result = RatingCalculator.rank(RatingScheme.DEFAULT, CONVERSION, List.of());

        assertThat(result.rows()).isEmpty();
        assertThat(result.limits()).isEqualTo(new RatingResult.Limits(0, 0, 0, false, false));
    }

    static Stream<Arguments> fixtureCases() {
        return StreamSupport.stream(RatingCasesFixture.root().get("cases").spliterator(), false)
                .map(node -> Arguments.of(node.get("name").asString(), node.get("scheme"), node.get("students"),
                        node.get("expected")));
    }

    static Stream<Arguments> fixtureLimits() {
        return StreamSupport.stream(RatingCasesFixture.root().get("limits").spliterator(), false)
                .map(node -> Arguments.of(node.get("name").asString(), node));
    }

    private static RatingScheme withLimits(RatingScheme.Limits limits) {
        RatingScheme d = RatingScheme.DEFAULT;
        return new RatingScheme(d.academicMax(), d.extraCap(), d.totalCap(), d.notCertified(), d.credit(),
                d.admission(), limits, d.tieBreak(), d.decimals());
    }

    private static Score score(List<Outcome> outcomes, BigDecimal extra) {
        return RatingCalculator.score(RatingScheme.DEFAULT, CONVERSION, candidate(1, outcomes, extra));
    }

    private static RatingCandidate candidate(int n, List<Outcome> outcomes, BigDecimal extra) {
        return new RatingCandidate(new UUID(0, n), Funding.REGIONAL_ORDER, outcomes, extra);
    }

    private static Outcome grade(UUID discipline, int grade) {
        return Outcome.grade(discipline, BigDecimal.ONE, grade, GradeScale.FIVE);
    }

    private static String display(BigDecimal value) {
        return value == null ? null : value.setScale(2, RoundingMode.HALF_UP).toPlainString();
    }

    private static String text(JsonNode node) {
        return node == null || node.isNull() ? null : node.asString();
    }
}
