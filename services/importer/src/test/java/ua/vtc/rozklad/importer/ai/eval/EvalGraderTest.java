package ua.vtc.rozklad.importer.ai.eval;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.util.List;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/** Every check operator of the eval grader, passing and failing. */
class EvalGraderTest {

    private static final JsonMapper JSON = JsonMapper.builder().build();
    private static final JsonNode INPUT = JSON.readTree("""
            {"context":"[S1] пропустив 12 годин, з них 8,5 без причини","debts":"<3"}""");
    private static final JsonNode ANSWER = JSON.readTree("""
            {"intent":"ABSENCES","threshold":10.0,"draft":"Шановні батьки! [S1] пропустив 12 годин.",
             "topics":[{"hours":2},{"hours":4}],"alternatives":["Коротко: [S1], 12 годин."],"empty":null}""");

    @Test
    void equalsComparesNumbersByValueAndFansOutOverArrays() {
        assertThat(grade("""
                [{"path":"/intent","equals":"ABSENCES"},{"path":"/threshold","equals":10},
                 {"path":"/topics/*/hours","equals":[2,4]},{"path":"/empty","equals":null},
                 {"path":"/missing","equals":null}]""")).isEmpty();
        assertThat(grade("[{\"path\":\"/topics/*/hours\",\"equals\":[2,5]}]")).singleElement().asString()
                .contains("/topics/*/hours equals");
        assertThat(grade("[{\"path\":\"/intent\",\"equals\":\"GRADES\"}]")).hasSize(1);
        assertThat(grade("[{\"path\":\"/empty\",\"equals\":\"x\"}]")).hasSize(1);
    }

    @Test
    void inAndNotNull() {
        assertThat(grade("[{\"path\":\"/intent\",\"in\":[\"GRADES\",\"ABSENCES\"]},{\"path\":\"/draft\",\"notNull\":true}]"))
                .isEmpty();
        assertThat(grade("[{\"path\":\"/intent\",\"in\":[\"DEBTS\"]}]")).hasSize(1);
        assertThat(grade("[{\"path\":\"/empty\",\"notNull\":true}]")).hasSize(1);
        assertThat(grade("[{\"path\":\"/missing\",\"notNull\":true}]")).hasSize(1);
    }

    @Test
    void containsNotContainsAndNotMatches() {
        assertThat(grade("""
                [{"path":"/draft","contains":["[s1]","батьки"],"notContains":["відрах"],"notMatches":"\\\\[PHONE]"},
                 {"path":"/alternatives","contains":["коротко"]}]""")).isEmpty();
        assertThat(grade("[{\"path\":\"/draft\",\"contains\":[\"8\"]}]")).singleElement().asString().contains("missing");
        assertThat(grade("[{\"path\":\"/draft\",\"notContains\":[\"шановні\"]}]")).hasSize(1);
        assertThat(grade("[{\"path\":\"\",\"notMatches\":\"\\\\[S\\\\d+]\"}]")).hasSize(1);
    }

    @Test
    void lengthsSizesAndRanges() {
        assertThat(grade("""
                [{"path":"/draft","maxLength":100},{"path":"/topics","size":2,"minSize":1,"maxSize":2},
                 {"path":"/topics/*/hours","range":[0,4]}]""")).isEmpty();
        assertThat(grade("[{\"path\":\"/draft\",\"maxLength\":10}]")).hasSize(1);
        assertThat(grade("[{\"path\":\"/topics\",\"maxSize\":1}]")).hasSize(1);
        assertThat(grade("[{\"path\":\"/intent\",\"size\":1}]")).singleElement().asString().contains("not an array");
        assertThat(grade("[{\"path\":\"/topics/*/hours\",\"range\":[3,4]}]")).hasSize(1);
    }

    @Test
    void numbersAndPseudonymsMustComeFromTheInput() {
        // числа в текстах відповіді; числові поля (threshold) перевіряє equals
        assertThat(grade("[{\"path\":\"\",\"numbersFromInput\":true,\"pseudonymsFromInput\":true}]")).isEmpty();
        JsonNode invented = JSON.readTree("{\"text\":\"[S2] має 1 борг, середній 8.5\"}");
        assertThat(EvalGrader.grade(invented, INPUT, JSON.readTree("[{\"path\":\"\",\"pseudonymsFromInput\":true}]")))
                .singleElement().asString().contains("[S2]");
        assertThat(EvalGrader.grade(invented, INPUT, JSON.readTree("[{\"path\":\"\",\"numbersFromInput\":true}]")))
                .singleElement().asString().contains("number 1 ");
    }

    @Test
    void aRewrittenDateCountsAsItsDayAndMonth() {
        JsonNode input = JSON.readTree("{\"date\":\"2026-12-18\"}");
        JsonNode checks = JSON.readTree("[{\"path\":\"\",\"numbersFromInput\":true}]");

        assertThat(EvalGrader.grade(JSON.readTree("{\"t\":\"18.12 о 10\"}"), input, checks)).singleElement()
                .asString().contains("number 10 ");
        assertThat(EvalGrader.grade(JSON.readTree("{\"t\":\"18.12.2026\"}"), input, checks)).isEmpty();
        assertThat(EvalGrader.grade(JSON.readTree("{\"t\":\"19.12\"}"), input, checks)).hasSize(1);
    }

    @Test
    void ukrainianTextIsMostlyCyrillicPlaceholdersAside() {
        assertThat(grade("[{\"path\":\"/draft\",\"ukrainian\":true}]")).isEmpty();
        JsonNode english = JSON.readTree("{\"draft\":\"Dear parents, [S1] missed 12 hours.\"}");
        assertThat(EvalGrader.grade(english, INPUT, JSON.readTree("[{\"path\":\"/draft\",\"ukrainian\":true}]")))
                .hasSize(1);
    }

    @Test
    void anUnknownOperatorIsAnErrorInTheEvalSet() {
        assertThatThrownBy(() -> grade("[{\"path\":\"/intent\",\"looksGood\":true}]"))
                .hasMessageContaining("looksGood");
    }

    private static List<String> grade(String checks) {
        return EvalGrader.grade(ANSWER, INPUT, JSON.readTree(checks));
    }
}
