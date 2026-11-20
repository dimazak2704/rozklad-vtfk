package ua.vtc.rozklad.core.assist;

import java.time.Instant;
import java.util.Map;
import java.util.UUID;
import tools.jackson.databind.JsonNode;

/**
 * A kept AI answer: masked output only (pseudonyms, no names) and pseudonym → student id. The caller puts names back
 * after its own access check. Gone after 7 days.
 */
public record StoredSuggestion(UUID id, AssistPurpose purpose, UUID ownerAccountId, String scopeKey,
                               AssistMode source, JsonNode maskedOutput, Map<String, UUID> pseudonyms,
                               Instant createdAt, Instant expiresAt) {

    public StoredSuggestion {
        pseudonyms = Map.copyOf(pseudonyms);
    }
}
