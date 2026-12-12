package ua.vtc.rozklad.core.rating;

import static org.assertj.core.api.Assertions.assertThat;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.stream.Stream;
import java.util.stream.StreamSupport;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.MethodSource;
import tools.jackson.databind.JsonNode;
import ua.vtc.rozklad.core.journal.GradeScale;
import ua.vtc.rozklad.core.rating.RatingCandidate.Kind;
import ua.vtc.rozklad.core.rating.RatingCandidate.Outcome;
import ua.vtc.rozklad.core.rating.RatingResult.Score;
import ua.vtc.rozklad.core.rating.internal.forecast.Predictions;
import ua.vtc.rozklad.core.rating.internal.forecast.Predictions.Prediction;

/**
 * The student forecast (3-2a) agrees with the shared fixture {@code testdata/rating-cases.json}: every journal
 * outcome of the fixture (grades of any scale, «на», a missing result) is what {@link Predictions} makes of a
 * gradebook summary with that grade as the КП mean, and the forecast's score of such a student is the fixture's.
 * Students with credits («зар»/«нз», not journal grades) are left out.
 */
class ForecastAgreesWithRatingCasesTest {

    @ParameterizedTest(name = "{0}")
    @MethodSource("fixtureCases")
    void theForecastScoresEveryJournalStudentAsTheFixtureSays(String name, JsonNode overrides, JsonNode students,
                                                              JsonNode expected) {
        RatingScheme scheme = RatingCasesFixture.scheme(overrides);
        Map<UUID, JsonNode> rows = new HashMap<>();
        expected.get("rows").forEach(row -> rows.put(UUID.fromString(row.get("id").asString()), row));
        int checked = 0;
        for (RatingCandidate fixture : RatingCasesFixture.candidates(students)) {
            if (fixture.outcomes().stream().anyMatch(o -> o.kind() == Kind.CREDITED || o.kind() == Kind.NOT_CREDITED)) {
                continue;
            }
            List<Outcome> predicted = new ArrayList<>();
            for (Outcome outcome : fixture.outcomes()) {
                Prediction prediction = predict(outcome);
                assertThat(prediction.kind()).as(name).isEqualTo(outcome.kind());
                predicted.add(prediction.kind() == Kind.GRADE
                        ? Outcome.grade(outcome.disciplineId(), outcome.coefficient(), prediction.grade(),
                        outcome.scale())
                        : Outcome.of(outcome.disciplineId(), outcome.coefficient(), prediction.kind()));
            }
            assertThat(predicted).as(name).isEqualTo(fixture.outcomes());
            Score score = RatingCalculator.score(scheme, RatingCasesFixture.conversion(), new RatingCandidate(
                    fixture.studentId(), fixture.funding(), predicted, fixture.extraPoints()));
            JsonNode want = rows.get(fixture.studentId());
            assertThat(display(score.total())).as(name + " total").isEqualTo(want.get("total").asString());
            assertThat(display(score.academic())).as(name + " academic").isEqualTo(want.get("academic").asString());
            assertThat(score.exclusions().stream().map(Enum::name).toList()).as(name + " exclusions")
                    .containsExactlyElementsOf(StreamSupport.stream(want.get("exclusions").spliterator(), false)
                            .map(JsonNode::asString).toList());
            checked++;
        }
        if (checked == 0) {
            // лише студенти із заліками: журнал «зар»/«нз» оцінкою не дає, прогноз їх не будує
            assertThat(students.toString()).as(name).containsAnyOf("\"CREDITED\"", "\"NOT_CREDITED\"");
        }
    }

    /** A gradebook whose КП mean is the fixture's grade (or nothing for MISSING, a mean of 0 with «на» cells). */
    private static Prediction predict(Outcome outcome) {
        return switch (outcome.kind()) {
            case GRADE -> Predictions.predict(outcome.scale(), List.of(BigDecimal.valueOf(outcome.grade())), null, 0);
            case NOT_CERTIFIED -> Predictions.predict(GradeScale.FIVE, List.of(BigDecimal.ZERO), null, 1);
            case MISSING -> Predictions.predict(GradeScale.FIVE, List.of(), null, 0);
            default -> throw new IllegalArgumentException(outcome.kind().name());
        };
    }

    private static String display(BigDecimal value) {
        return value.setScale(2, RoundingMode.HALF_UP).toPlainString();
    }

    static Stream<Arguments> fixtureCases() {
        return StreamSupport.stream(RatingCasesFixture.root().get("cases").spliterator(), false)
                .map(node -> Arguments.of(node.get("name").asString(), node.get("scheme"), node.get("students"),
                        node.get("expected")));
    }
}
