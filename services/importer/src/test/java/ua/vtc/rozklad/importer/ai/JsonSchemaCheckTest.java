package ua.vtc.rozklad.importer.ai;

import static org.assertj.core.api.Assertions.assertThat;
import static ua.vtc.rozklad.importer.ai.AiSchemas.arrayOf;
import static ua.vtc.rozklad.importer.ai.AiSchemas.date;
import static ua.vtc.rozklad.importer.ai.AiSchemas.enumOf;
import static ua.vtc.rozklad.importer.ai.AiSchemas.integer;
import static ua.vtc.rozklad.importer.ai.AiSchemas.nullable;
import static ua.vtc.rozklad.importer.ai.AiSchemas.object;
import static ua.vtc.rozklad.importer.ai.AiSchemas.props;
import static ua.vtc.rozklad.importer.ai.AiSchemas.string;

import java.util.Map;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.json.JsonMapper;

class JsonSchemaCheckTest {

    private static final JsonMapper JSON = JsonMapper.builder().build();
    private static final Map<String, Object> SCHEMA = object(props(
            "kind", enumOf("A", "B"),
            "count", integer(),
            "day", date(),
            "note", nullable("string"),
            "items", arrayOf(object(props("title", string())))));

    @Test
    void aFittingAnswerHasNoViolations() {
        assertThat(check("""
                {"kind":"A","count":3,"day":"2026-11-20","note":null,"items":[{"title":"x"}]}""")).isEmpty();
        assertThat(check("""
                {"kind":"B","count":3.0,"day":"2026-11-20","note":"так","items":[]}""")).isEmpty();
    }

    @Test
    void violationsNameThePathButNotTheValue() {
        assertThat(check("""
                {"kind":"C","count":"три","day":"20.11.2026","note":5,"items":[{"title":"x","extra":"Секрет"}]}"""))
                .containsExactly("$.kind: not one of the allowed values", "$.count: expected integer",
                        "$.day: expected a date YYYY-MM-DD", "$.note: no anyOf option fits",
                        "$.items[0]: unexpected property")
                .noneMatch(violation -> violation.contains("Секрет"));
    }

    @Test
    void missingPropertiesAndWrongRootAreReported() {
        assertThat(check("{\"kind\":\"A\"}")).contains("$.count: required", "$.day: required", "$.items: required");
        assertThat(check("[]")).containsExactly("$: expected object");
        assertThat(check("{\"kind\":\"A\",\"count\":1.5,\"day\":\"2026-11-20\",\"note\":null,\"items\":{}}"))
                .containsExactly("$.count: expected integer", "$.items: expected array");
    }

    private static java.util.List<String> check(String json) {
        return JsonSchemaCheck.violations(JSON.readTree(json), SCHEMA);
    }
}
