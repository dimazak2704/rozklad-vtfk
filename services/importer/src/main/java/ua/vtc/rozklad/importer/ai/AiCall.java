package ua.vtc.rozklad.importer.ai;

import java.util.Map;
import java.util.Objects;

/**
 * One text call with its own settings (the assist purposes, {@code ai/purpose/<X>Spec}): {@code null} model, effort
 * or token cap fall back to {@code app.ai.model-text}, {@code effort-text} and {@code max-tokens}.
 *
 * @param system      system prompt; {@code null} → the importer's default system prompt
 * @param instruction the user message (the masked input inside tags)
 * @param schema      JSON schema of the answer; the answer is checked against it
 */
public record AiCall(AiPurpose purpose, String system, String instruction, Map<String, Object> schema, String model,
                     String effort, Long maxTokens) {

    public AiCall {
        Objects.requireNonNull(purpose, "purpose");
        Objects.requireNonNull(instruction, "instruction");
        Objects.requireNonNull(schema, "schema");
    }

    public static AiCall of(AiPurpose purpose, String instruction, Map<String, Object> schema) {
        return new AiCall(purpose, null, instruction, schema, null, null, null);
    }
}
