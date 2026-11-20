package ua.vtc.rozklad.importer.ai.purpose;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.MethodSource;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import ua.vtc.rozklad.importer.ai.AiPurpose;
import ua.vtc.rozklad.importer.ai.JsonSchemaCheck;
import ua.vtc.rozklad.importer.assist.AssistPayloadGuard;

/** Every assist purpose has one spec whose demo and test answers fit its schema and carry no personal data. */
class AssistPurposeSpecsTest {

    private static final JsonMapper JSON = JsonMapper.builder().build();

    static List<AssistPurposeSpec> specs() {
        return List.of(new StudentListLayoutSpec(), new ProgramTopicsSpec(), new SheetsColumnAlignSpec(),
                new NlQuerySpec(), new ReportIntentSpec(), new GroupSummarySpec(), new TextDraftSpec(),
                new PedCouncilNarrativeSpec());
    }

    @Test
    void everyAssistPurposeHasExactlyOneSpec() {
        AssistPurposeSpecs registry = new AssistPurposeSpecs(specs());

        for (AiPurpose purpose : AiPurpose.values()) {
            assertThat(registry.find(purpose).isPresent()).as("%s", purpose).isEqualTo(purpose.assist());
        }
        assertThat(registry.all()).hasSize(8);
    }

    @Test
    void aMissingDuplicateOrForeignSpecStopsTheStart() {
        List<AssistPurposeSpec> missing = new ArrayList<>(specs());
        missing.removeLast();
        assertThatThrownBy(() -> new AssistPurposeSpecs(missing)).hasMessageContaining("PED_COUNCIL_NARRATIVE");

        List<AssistPurposeSpec> duplicate = new ArrayList<>(specs());
        duplicate.add(new TextDraftSpec());
        assertThatThrownBy(() -> new AssistPurposeSpecs(duplicate)).hasMessageContaining("Two specs");

        List<AssistPurposeSpec> foreign = new ArrayList<>(specs());
        foreign.add(new TextDraftSpec() {
            @Override
            public AiPurpose purpose() {
                return AiPurpose.ORDER_DOCUMENT;
            }
        });
        assertThatThrownBy(() -> new AssistPurposeSpecs(foreign)).hasMessageContaining("not an assist purpose");
    }

    @ParameterizedTest
    @MethodSource("specs")
    void demoAndTestAnswersFitTheSchema(AssistPurposeSpec spec) throws IOException {
        for (String folder : List.of("ai-demo", "ai-fake")) {
            JsonNode answer = JSON.readTree(resource(folder + "/" + spec.purpose().name() + ".json"));
            assertThat(JsonSchemaCheck.violations(answer, spec.schema())).as("%s/%s", folder, spec.purpose()).isEmpty();
        }
    }

    @ParameterizedTest
    @MethodSource("specs")
    void demoAnswersAreLabelledAndCarryNoPersonalData(AssistPurposeSpec spec) throws IOException {
        String demo = resource("ai-demo/" + spec.purpose().name() + ".json");

        assertThat(demo).contains("Демо-ШІ");
        assertThat(new AssistPayloadGuard("demo", List.of(), List.of()).check(JSON.readTree(demo))).isEmpty();
    }

    @ParameterizedTest
    @MethodSource("specs")
    void specsAreUsable(AssistPurposeSpec spec) {
        assertThat(spec.purpose().assist()).isTrue();
        assertThat(spec.dailyCap()).isPositive();
        assertThat(spec.prompt()).isNotBlank();
        assertThat(spec.system()).contains("<input>");
        assertThat(spec.instruction("{\"a\":1}")).endsWith("<input>\n{\"a\":1}\n</input>");
        // структуровані виходи: кожен об'єкт закритий і всі його властивості обов'язкові
        assertThat(spec.schema()).containsEntry("type", "object").containsEntry("additionalProperties", false);
        assertClosedObjects(spec.schema());
    }

    @SuppressWarnings("unchecked")
    private static void assertClosedObjects(Object node) {
        if (node instanceof java.util.Map<?, ?> map) {
            if ("object".equals(map.get("type"))) {
                assertThat(map.get("additionalProperties")).isEqualTo(false);
                assertThat((List<Object>) map.get("required"))
                        .containsExactlyInAnyOrderElementsOf(((java.util.Map<String, Object>) map.get("properties")).keySet());
            }
            map.values().forEach(AssistPurposeSpecsTest::assertClosedObjects);
        } else if (node instanceof List<?> list) {
            list.forEach(AssistPurposeSpecsTest::assertClosedObjects);
        }
    }

    private static String resource(String path) throws IOException {
        try (InputStream in = AssistPurposeSpecsTest.class.getClassLoader().getResourceAsStream(path)) {
            assertThat(in).as(path).isNotNull();
            return new String(in.readAllBytes(), StandardCharsets.UTF_8);
        }
    }
}
