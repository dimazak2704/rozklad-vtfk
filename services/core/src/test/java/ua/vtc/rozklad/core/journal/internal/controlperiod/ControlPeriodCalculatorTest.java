package ua.vtc.rozklad.core.journal.internal.controlperiod;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.io.IOException;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.EnumSet;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Stream;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.MethodSource;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import ua.vtc.rozklad.core.journal.ColumnKind;
import ua.vtc.rozklad.core.journal.ColumnState;
import ua.vtc.rozklad.core.journal.ControlPeriodStatus;
import ua.vtc.rozklad.core.journal.MarkAverageMode;
import ua.vtc.rozklad.core.journal.internal.controlperiod.ControlPeriodCalculator.Cell;
import ua.vtc.rozklad.core.journal.internal.controlperiod.ControlPeriodCalculator.Column;
import ua.vtc.rozklad.core.journal.internal.controlperiod.ControlPeriodCalculator.Exclusion;
import ua.vtc.rozklad.core.journal.internal.controlperiod.ControlPeriodCalculator.Override;
import ua.vtc.rozklad.core.journal.internal.controlperiod.ControlPeriodCalculator.Result;
import ua.vtc.rozklad.core.journal.internal.controlperiod.ControlPeriodCalculator.Skip;
import ua.vtc.rozklad.core.journal.internal.controlperiod.ControlPeriodCalculator.Sources;

/**
 * {@link ControlPeriodCalculator} against the shared table {@code testdata/control-periods.json} (the web's live
 * preview reads the same file), plus the rules the table does not carry: why a column is left out, and the settings'
 * own guards.
 */
class ControlPeriodCalculatorTest {

    private static final LocalDate STARTS = LocalDate.of(2026, 9, 1);
    private static final LocalDate ENDS = LocalDate.of(2026, 10, 31);

    @ParameterizedTest(name = "{0}")
    @MethodSource("fixtureCases")
    void computesAsTheSharedTableSays(String name, ControlPeriodSettings settings, List<Column> columns,
                                      Map<UUID, Cell> cells, Override override, Map<String, UUID> ids,
                                      JsonNode expected) {
        Sources sources = ControlPeriodCalculator.sources(settings, columns);
        Result result = ControlPeriodCalculator.compute(settings, sources, cells, override);

        assertThat(result.status()).isEqualTo(ControlPeriodStatus.valueOf(expected.get("status").asString()));
        assertThat(result.value()).isEqualTo(decimal(expected.get("value")));
        assertThat(result.computed()).isEqualTo(decimal(expected.get("computed")));
        assertThat(result.average()).isEqualTo(decimal(expected.get("average")));
        List<UUID> used = new ArrayList<>();
        expected.get("used").forEach(id -> used.add(ids.get(id.asString())));
        assertThat(result.used()).extracting(ControlPeriodCalculator.Used::columnId).containsExactlyElementsOf(used);
        Map<UUID, Skip> skipped = new LinkedHashMap<>();
        expected.get("skipped").properties().forEach(entry -> skipped.put(ids.get(entry.getKey()),
                Skip.valueOf(entry.getValue().asString())));
        Map<UUID, Skip> actual = new LinkedHashMap<>();
        result.skipped().forEach(skip -> actual.put(skip.columnId(), skip.reason()));
        assertThat(actual).isEqualTo(skipped);
        assertThat(result.overridden()).isEqualTo(override != null);
        assertThat(result.overrideReason()).isEqualTo(override == null ? null : override.reason());
    }

    @Test
    void theTableCarriesEnoughCases() throws IOException {
        assertThat(fixture().get("cases").size()).isGreaterThanOrEqualTo(20);
    }

    @Test
    void eachLeftOutColumnSaysWhy() {
        Column kp = column(ColumnKind.CONTROL_PERIOD, ColumnState.ACTIVE, ENDS, false);
        Column hidden = column(ColumnKind.LESSON, ColumnState.HIDDEN, STARTS.plusDays(7), true);
        Column outside = column(ColumnKind.LESSON, ColumnState.ACTIVE, ENDS.plusDays(1), true);
        Column lab = column(ColumnKind.LAB, ColumnState.ACTIVE, STARTS.plusDays(8), true);
        Column notCounted = column(ColumnKind.MODULE, ColumnState.ACTIVE, STARTS.plusDays(9), false);
        Column unticked = column(ColumnKind.LESSON, ColumnState.ACTIVE, STARTS.plusDays(10), true);
        Column counted = column(ColumnKind.LESSON, ColumnState.ACTIVE, STARTS, true);
        ControlPeriodSettings settings = new ControlPeriodSettings(SourceMode.PERIOD_AUTO,
                EnumSet.of(ColumnKind.LESSON, ColumnKind.MODULE), Rounding.HALF_UP, 0, 1, STARTS, ENDS,
                Map.of(unticked.id(), false));

        Sources sources = ControlPeriodCalculator.sources(settings,
                List.of(kp, hidden, outside, lab, notCounted, unticked, counted));

        assertThat(sources.included()).containsExactly(counted);
        assertThat(sources.excluded()).containsExactly(
                Map.entry(kp.id(), Exclusion.CONTROL_PERIOD), Map.entry(hidden.id(), Exclusion.HIDDEN),
                Map.entry(outside.id(), Exclusion.OUTSIDE_PERIOD), Map.entry(lab.id(), Exclusion.KIND_EXCLUDED),
                Map.entry(notCounted.id(), Exclusion.NOT_COUNTED), Map.entry(unticked.id(), Exclusion.UNTICKED));
    }

    @Test
    void theFinalAndTheExamAreNeverSourcesEvenWhenTicked() {
        Column semesterFinal = column(ColumnKind.SEMESTER_FINAL, ColumnState.ACTIVE, ENDS, false);
        Column exam = column(ColumnKind.EXAM, ColumnState.ACTIVE, ENDS, false);
        Column lesson = column(ColumnKind.LESSON, ColumnState.ACTIVE, STARTS, true);
        ControlPeriodSettings settings = new ControlPeriodSettings(SourceMode.EXPLICIT, Set.of(), Rounding.HALF_UP,
                0, 1, STARTS, ENDS, Map.of(semesterFinal.id(), true, exam.id(), true, lesson.id(), true));

        Sources sources = ControlPeriodCalculator.sources(settings, List.of(semesterFinal, exam, lesson));

        assertThat(sources.included()).containsExactly(lesson);
        assertThat(sources.excluded()).containsExactly(Map.entry(semesterFinal.id(), Exclusion.FINAL),
                Map.entry(exam.id(), Exclusion.FINAL));
    }

    @Test
    void explicitModeLeavesOutWhatIsNotTicked() {
        Column ticked = column(ColumnKind.OTHER, ColumnState.ACTIVE, ENDS.plusDays(30), false);
        Column inside = column(ColumnKind.LESSON, ColumnState.ACTIVE, STARTS, true);
        ControlPeriodSettings settings = new ControlPeriodSettings(SourceMode.EXPLICIT, Set.of(), Rounding.HALF_UP,
                0, 1, STARTS, ENDS, Map.of(ticked.id(), true));

        Sources sources = ControlPeriodCalculator.sources(settings, List.of(inside, ticked));

        assertThat(sources.included()).containsExactly(ticked);
        assertThat(sources.excluded()).containsExactly(Map.entry(inside.id(), Exclusion.NOT_TICKED));
    }

    @Test
    void aValueMarkWithoutAValueIsSkipped() {
        Column lesson = column(ColumnKind.LESSON, ColumnState.ACTIVE, STARTS, true);
        ControlPeriodSettings settings = ControlPeriodSettings.defaults(STARTS, ENDS);

        Result result = ControlPeriodCalculator.compute(settings, ControlPeriodCalculator.sources(settings,
                List.of(lesson)), Map.of(lesson.id(), new Cell(null, MarkAverageMode.VALUE, null)), null);

        assertThat(result.status()).isEqualTo(ControlPeriodStatus.NO_GRADES);
        assertThat(result.skipped()).extracting(ControlPeriodCalculator.Skipped::reason)
                .containsExactly(Skip.NO_VALUE);
    }

    @Test
    void theSettingsGuardTheirOwnBounds() {
        assertThatThrownBy(() -> new ControlPeriodSettings(SourceMode.PERIOD_AUTO,
                EnumSet.of(ColumnKind.CONTROL_PERIOD), Rounding.HALF_UP, 0, 1, STARTS, ENDS, Map.of()))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> new ControlPeriodSettings(SourceMode.PERIOD_AUTO, Set.of(), Rounding.HALF_UP, 2,
                1, STARTS, ENDS, Map.of())).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> new ControlPeriodSettings(SourceMode.PERIOD_AUTO, Set.of(), Rounding.HALF_UP, 0,
                0, STARTS, ENDS, Map.of())).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> new ControlPeriodSettings(SourceMode.PERIOD_AUTO, Set.of(), Rounding.HALF_UP, 0,
                ControlPeriodSettings.MIN_GRADES_MAX + 1, STARTS, ENDS, Map.of()))
                .isInstanceOf(IllegalArgumentException.class);
        assertThat(ControlPeriodSettings.defaults(STARTS, ENDS).includeKinds())
                .as("the КП never counts itself, the final or the exam")
                .doesNotContain(ColumnKind.CONTROL_PERIOD, ColumnKind.SEMESTER_FINAL, ColumnKind.EXAM)
                .hasSize(ColumnKind.values().length - 3);
    }

    @Test
    void theStoredKindsRoundTrip() {
        Set<ColumnKind> kinds = EnumSet.of(ColumnKind.MODULE, ColumnKind.LESSON);

        assertThat(ControlPeriodStore.kinds(kinds)).isEqualTo("LESSON,MODULE");
        assertThat(ControlPeriodStore.parseKinds("LESSON, MODULE")).isEqualTo(kinds);
        assertThat(ControlPeriodStore.parseKinds("")).isEmpty();
    }

    static Stream<Arguments> fixtureCases() throws IOException {
        JsonNode fixture = fixture();
        LocalDate startsOn = LocalDate.parse(fixture.get("period").get("startsOn").asString());
        LocalDate endsOn = LocalDate.parse(fixture.get("period").get("endsOn").asString());
        Map<String, UUID> ids = new HashMap<>();
        List<Column> columns = new ArrayList<>();
        for (JsonNode node : fixture.get("columns")) {
            UUID id = UUID.nameUUIDFromBytes(node.get("id").asString().getBytes(StandardCharsets.UTF_8));
            ids.put(node.get("id").asString(), id);
            columns.add(new Column(id, ColumnKind.valueOf(node.get("kind").asString()),
                    ColumnState.valueOf(node.get("state").asString()), LocalDate.parse(node.get("date").asString()),
                    node.get("countsInAverage").asBoolean()));
        }
        JsonNode marks = fixture.get("marks");
        JsonNode defaults = fixture.get("defaults");
        List<Arguments> cases = new ArrayList<>();
        for (JsonNode node : fixture.get("cases")) {
            JsonNode own = node.get("settings");
            JsonNode mode = setting(own, defaults, "mode");
            EnumSet<ColumnKind> kinds = EnumSet.noneOf(ColumnKind.class);
            setting(own, defaults, "includeKinds").forEach(kind -> kinds.add(ColumnKind.valueOf(kind.asString())));
            Map<UUID, Boolean> marked = new HashMap<>();
            if (own != null && own.has("marked")) {
                own.get("marked").properties().forEach(entry -> marked.put(ids.get(entry.getKey()),
                        entry.getValue().asBoolean()));
            }
            ControlPeriodSettings settings = new ControlPeriodSettings(SourceMode.valueOf(mode.asString()), kinds,
                    Rounding.valueOf(setting(own, defaults, "rounding").asString()),
                    setting(own, defaults, "decimals").asInt(), setting(own, defaults, "minGrades").asInt(),
                    startsOn, endsOn, marked);
            Map<UUID, Cell> cells = new HashMap<>();
            node.get("cells").properties().forEach(entry -> {
                JsonNode cell = entry.getValue();
                JsonNode mark = cell.has("mark") ? marks.get(cell.get("mark").asString()) : null;
                cells.put(ids.get(entry.getKey()), new Cell(cell.has("grade") ? cell.get("grade").asInt() : null,
                        mark == null ? null : MarkAverageMode.valueOf(mark.get("averageMode").asString()),
                        mark == null ? null : decimal(mark.get("numericValue"))));
            });
            JsonNode overrideNode = node.get("override");
            Override override = overrideNode == null || overrideNode.isNull() ? null
                    : new Override(overrideNode.get("grade").asInt(), overrideNode.get("reason").asString());
            cases.add(Arguments.of(node.get("name").asString(), settings, columns, cells, override, ids,
                    node.get("expected")));
        }
        return cases.stream();
    }

    private static JsonNode setting(JsonNode own, JsonNode defaults, String name) {
        return own != null && own.has(name) ? own.get(name) : defaults.get(name);
    }

    private static Column column(ColumnKind kind, ColumnState state, LocalDate date, boolean counts) {
        return new Column(UUID.randomUUID(), kind, state, date, counts);
    }

    private static BigDecimal decimal(JsonNode node) {
        return node == null || node.isNull() ? null : new BigDecimal(node.asString());
    }

    /** The table at the repository root, found from the module directory Maven runs in. */
    static JsonNode fixture() throws IOException {
        Path dir = Path.of("").toAbsolutePath();
        while (dir != null && !Files.exists(dir.resolve("testdata/control-periods.json"))) {
            dir = dir.getParent();
        }
        if (dir == null) {
            throw new IllegalStateException("testdata/control-periods.json not found above the working directory");
        }
        return JsonMapper.builder().build().readTree(Files.readString(dir.resolve("testdata/control-periods.json"),
                StandardCharsets.UTF_8));
    }
}
