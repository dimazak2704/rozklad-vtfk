package ua.vtc.rozklad.core.assist;

import java.util.Objects;
import java.util.UUID;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.node.JsonNodeFactory;

/**
 * One AI call through {@link AssistFacade#ask}: the purpose, whose names to mask and the input (a JSON tree; text
 * values and property names are masked; ids and UUIDs do not belong in it). With {@link #keep} the masked answer is
 * also stored as a suggestion for 7 days.
 */
public record AssistRequest(AssistPurpose purpose, MaskingScope scope, JsonNode input, Keep keep) {

    public AssistRequest {
        Objects.requireNonNull(purpose, "purpose");
        Objects.requireNonNull(scope, "scope");
        Objects.requireNonNull(input, "input");
    }

    public static AssistRequest of(AssistPurpose purpose, MaskingScope scope, JsonNode input) {
        return new AssistRequest(purpose, scope, input, null);
    }

    /** Plain text as the input. */
    public static AssistRequest text(AssistPurpose purpose, MaskingScope scope, String text) {
        return of(purpose, scope, JsonNodeFactory.instance.stringNode(Objects.requireNonNull(text, "text")));
    }

    /**
     * Store the masked answer as a suggestion.
     *
     * @param ownerAccountId who may read it back ({@code null} for a shared one, such as the weekly group pulse)
     * @param scopeKey       what it is about, for {@link AssistFacade#latestSuggestion} (for example
     *                       {@code group:<id>:2026-W47}); may be {@code null}
     */
    public AssistRequest keep(UUID ownerAccountId, String scopeKey) {
        return new AssistRequest(purpose, scope, input, new Keep(ownerAccountId, scopeKey));
    }

    /** Where a stored suggestion belongs. */
    public record Keep(UUID ownerAccountId, String scopeKey) {

        public static final int MAX_SCOPE_KEY = 200;

        public Keep {
            if (scopeKey != null && (scopeKey.isBlank() || scopeKey.length() > MAX_SCOPE_KEY)) {
                throw new IllegalArgumentException("scopeKey must be 1.." + MAX_SCOPE_KEY + " characters");
            }
        }
    }
}
