package ua.vtc.rozklad.core.assist;

import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import tools.jackson.databind.JsonNode;

/**
 * The answer of an AI call.
 *
 * @param suggestionId the stored suggestion when the request asked to keep it, otherwise {@code null}
 * @param source       {@link AssistMode#LIVE} or {@link AssistMode#DEMO} (the UI labels demo answers)
 * @param output       the answer with pseudonyms put back as «Прізвище Ім'я»
 * @param maskedOutput the answer as the provider gave it ({@code [S1]} pseudonyms, no names)
 * @param pseudonyms   pseudonym → student id, for callers that render names their own way
 */
public record AssistAnswer(UUID suggestionId, AssistPurpose purpose, AssistMode source, JsonNode output,
                           JsonNode maskedOutput, Map<String, UUID> pseudonyms) {

    public AssistAnswer {
        Objects.requireNonNull(purpose, "purpose");
        Objects.requireNonNull(source, "source");
        Objects.requireNonNull(output, "output");
        Objects.requireNonNull(maskedOutput, "maskedOutput");
        pseudonyms = Map.copyOf(pseudonyms);
    }
}
