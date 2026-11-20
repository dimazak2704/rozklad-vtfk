package ua.vtc.rozklad.core.journal;

import static org.assertj.core.api.Assertions.assertThat;

import java.io.IOException;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.stream.Stream;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.MethodSource;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * {@link GradeAverages} against the shared fixture {@code testdata/journal-averages.json} (the web's row summary
 * reads the same file), plus the edges the fixture does not need to carry.
 */
class GradeAveragesTest {

    private static final LocalDate DEFAULT_DATE = LocalDate.of(2026, 9, 1);

    @ParameterizedTest(name = "{0}")
    @MethodSource("fixtureCases")
    void summarisesAsTheSharedFixtureSays(String name, List<GradeAverages.Cell> cells, JsonNode expected) {
        GradeAverages.Summary summary = GradeAverages.summarize(cells);

        assertThat(summary.average()).isEqualTo(decimal(expected.get("average")));
        assertThat(summary.gradedCount()).isEqualTo(expected.get("gradedCount").asInt());
        assertThat(summary.lastControlPeriod()).isEqualTo(decimal(expected.get("lastControlPeriod")));
        assertThat(summary.twos()).isEqualTo(expected.get("twos").asInt());
        assertThat(summary.notCertified()).isEqualTo(expected.get("notCertified").asInt());
    }

    @Test
    void theFixtureNamesTheSameConstants() throws IOException {
        JsonNode fixture = fixture();

        assertThat(UUID.fromString(fixture.get("notCertifiedMarkId").asString()))
                .isEqualTo(GradeAverages.NOT_CERTIFIED_MARK);
        assertThat(fixture.get("unsatisfactoryMax").asInt()).isEqualTo(GradeAverages.UNSATISFACTORY_MAX);
        assertThat(fixture.get("cases").size()).isGreaterThanOrEqualTo(10);
    }

    @Test
    void aValueMarkWithoutAValueAddsNothing() {
        GradeAverages.Cell cell = cell(null, UUID.randomUUID(), MarkAverageMode.VALUE, null);

        assertThat(GradeAverages.averageValue(cell)).isEmpty();
        assertThat(GradeAverages.summarize(List.of(cell)).average()).isNull();
    }

    @Test
    void aMarkIdWithoutItsModeAddsNothing() {
        assertThat(GradeAverages.averageValue(cell(null, UUID.randomUUID(), null, null))).isEmpty();
    }

    @Test
    void aZeroGradeCountsAndIsUnsatisfactory() {
        GradeAverages.Summary summary = GradeAverages.summarize(List.of(cell(0, null, null, null),
                cell(5, null, null, null)));

        assertThat(summary.average()).isEqualByComparingTo("2.50");
        assertThat(summary.twos()).isEqualTo(1);
    }

    @Test
    void aControlPeriodWithoutAGradeIsNotTheLastValue() {
        GradeAverages.Cell graded = new GradeAverages.Cell(ColumnKind.CONTROL_PERIOD, ColumnState.ACTIVE, true,
                LocalDate.of(2026, 10, 1), 0, 4, null, null, null);
        GradeAverages.Cell markOnly = new GradeAverages.Cell(ColumnKind.CONTROL_PERIOD, ColumnState.ACTIVE, true,
                LocalDate.of(2026, 12, 1), 0, null, GradeAverages.NOT_CERTIFIED_MARK, MarkAverageMode.ZERO, null);

        assertThat(GradeAverages.summarize(List.of(graded, markOnly)).lastControlPeriod()).isEqualByComparingTo("4");
    }

    private static GradeAverages.Cell cell(Integer grade, UUID markId, MarkAverageMode mode, BigDecimal value) {
        return new GradeAverages.Cell(ColumnKind.LESSON, ColumnState.ACTIVE, true, DEFAULT_DATE, 0, grade, markId,
                mode, value);
    }

    static Stream<Arguments> fixtureCases() throws IOException {
        JsonNode fixture = fixture();
        JsonNode marks = fixture.get("marks");
        List<Arguments> cases = new ArrayList<>();
        for (JsonNode testCase : fixture.get("cases")) {
            List<GradeAverages.Cell> cells = new ArrayList<>();
            for (JsonNode cell : testCase.get("cells")) {
                JsonNode mark = cell.hasNonNull("mark") ? marks.get(cell.get("mark").asString()) : null;
                cells.add(new GradeAverages.Cell(
                        ColumnKind.valueOf(text(cell, "kind", "LESSON")),
                        ColumnState.valueOf(text(cell, "state", "ACTIVE")),
                        !cell.has("countsInAverage") || cell.get("countsInAverage").asBoolean(),
                        LocalDate.parse(text(cell, "date", DEFAULT_DATE.toString())),
                        cell.has("position") ? cell.get("position").asInt() : 0,
                        cell.hasNonNull("grade") ? cell.get("grade").asInt() : null,
                        mark == null ? null : UUID.fromString(mark.get("id").asString()),
                        mark == null ? null : MarkAverageMode.valueOf(mark.get("averageMode").asString()),
                        mark == null ? null : decimal(mark.get("numericValue"))));
            }
            cases.add(Arguments.of(testCase.get("name").asString(), cells, testCase.get("expected")));
        }
        return cases.stream();
    }

    private static String text(JsonNode node, String field, String fallback) {
        return node.hasNonNull(field) ? node.get(field).asString() : fallback;
    }

    private static BigDecimal decimal(JsonNode node) {
        return node == null || node.isNull() ? null : new BigDecimal(node.asString());
    }

    /** The fixture at the repository root, found from the module directory Maven runs in. */
    static JsonNode fixture() throws IOException {
        Path dir = Path.of("").toAbsolutePath();
        while (dir != null && !Files.exists(dir.resolve("testdata/journal-averages.json"))) {
            dir = dir.getParent();
        }
        if (dir == null) {
            throw new IllegalStateException("testdata/journal-averages.json not found above the working directory");
        }
        return JsonMapper.builder().build().readTree(Files.readString(dir.resolve("testdata/journal-averages.json"),
                StandardCharsets.UTF_8));
    }
}
