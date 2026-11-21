package ua.vtc.rozklad.importer.ai.eval;

import java.io.IOException;
import java.io.InputStream;
import java.io.UncheckedIOException;
import java.util.ArrayList;
import java.util.List;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import ua.vtc.rozklad.importer.ai.AiPurpose;

/**
 * The eval set of the assist purposes (D-F4): {@code src/test/resources/ai-eval/cases/<PURPOSE>.json} holds masked
 * inputs as core would send them, a reference answer and the checks a good answer passes ({@link EvalGrader}). The
 * same cases run against the fake provider in CI ({@code AiEvalSetTest}) and, with {@code -Dai.live=true}, against
 * the real API ({@code AiLiveEvalTest}).
 */
public final class EvalSuite {

    static final String ROOT = "ai-eval/cases/";
    private static final JsonMapper JSON = JsonMapper.builder().build();

    /** One case: a masked input, a reference answer and its checks. */
    public record EvalCase(AiPurpose purpose, String id, JsonNode input, JsonNode reference, JsonNode checks) {

        public List<String> grade(JsonNode answer) {
            return EvalGrader.grade(answer, input, checks);
        }
    }

    private EvalSuite() {
    }

    public static List<EvalCase> cases(AiPurpose purpose) {
        String path = ROOT + purpose.name() + ".json";
        try (InputStream in = EvalSuite.class.getClassLoader().getResourceAsStream(path)) {
            if (in == null) {
                throw new IllegalStateException("Missing eval set " + path);
            }
            JsonNode root = JSON.readTree(in);
            List<EvalCase> cases = new ArrayList<>();
            for (JsonNode node : root.get("cases")) {
                cases.add(new EvalCase(purpose, node.get("id").asString(), node.get("input"), node.get("reference"),
                        node.get("checks")));
            }
            return cases;
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    /** Assist purposes that have an eval set: all of them. */
    public static List<AiPurpose> purposes() {
        return java.util.Arrays.stream(AiPurpose.values()).filter(AiPurpose::assist).toList();
    }
}
