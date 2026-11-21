package ua.vtc.rozklad.importer.ai.purpose;

import java.util.Map;
import ua.vtc.rozklad.importer.ai.AiPurpose;

/**
 * One assist purpose (ROADMAP §5.7, §4.1 rule 6): the prompt, the answer schema, the model settings and the daily
 * call cap. Implementations are {@code @Component}s named {@code <X>Spec}; every assist value of {@link AiPurpose}
 * has exactly one ({@link AssistPurposeSpecs} checks it at start-up), plus a demo answer
 * {@code src/main/resources/ai-demo/<PURPOSE>.json} and a test answer {@code src/test/resources/ai-fake/<PURPOSE>.json}
 * that fit {@link #schema()}.
 *
 * <p>The prompt lives in {@code src/main/resources/ai-prompts/<version>/} ({@link AssistPrompts}); the model, effort
 * and token cap come from {@code app.ai.purposes.<PURPOSE>} (D-F4), so a spec only overrides them when the purpose
 * needs a code default. The input is core's masked JSON: students are pseudonyms ({@code [S1]}), other personal data
 * placeholders ({@code [PERSON]}, {@code [EMAIL]}, …). It is the whole user message, inside {@code <input>} tags.
 */
public interface AssistPurposeSpec {

    AiPurpose purpose();

    /** The task of the purpose ({@link AssistPrompts}, production version). */
    default String prompt() {
        return AssistPrompts.task(purpose());
    }

    /** JSON schema of the answer ({@code AiSchemas} DSL: every property required, optional ones nullable). */
    Map<String, Object> schema();

    /** At most this many calls of the purpose per Kyiv day (every outcome counts); more → 429. */
    int dailyCap();

    /** The shared rules and the task: stable for every call of the purpose, cached by the API. */
    default String system() {
        return AssistPrompts.system(purpose());
    }

    /** Model id when {@code app.ai.purposes} has none; {@code null} → {@code app.ai.model-text}. */
    default String model() {
        return null;
    }

    /** Output effort when {@code app.ai.purposes} has none; {@code null} → {@code app.ai.effort-text}. */
    default String effort() {
        return null;
    }

    /** Output token cap when {@code app.ai.purposes} has none; {@code null} → {@code app.ai.max-tokens}. */
    default Long maxTokens() {
        return null;
    }

    /** The user message: only the volatile masked input JSON, in tags, after the cached system prompt. */
    default String instruction(String maskedInputJson) {
        return "<input>\n" + maskedInputJson + "\n</input>";
    }
}
