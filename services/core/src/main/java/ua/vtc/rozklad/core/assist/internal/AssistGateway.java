package ua.vtc.rozklad.core.assist.internal;

import java.util.List;
import java.util.Objects;
import tools.jackson.databind.JsonNode;
import ua.vtc.rozklad.core.assist.AssistException;
import ua.vtc.rozklad.core.assist.AssistMode;
import ua.vtc.rozklad.core.assist.AssistPurpose;

/** The importer's assist API as core sees it ({@link ImporterAssistClient}; a stub in tests). */
public interface AssistGateway {

    /**
     * {@code POST /api/import/ai/assist/{purpose}} with an already masked input.
     *
     * @throws AssistException with the importer's failure mapped to core's codes
     */
    Answer ask(AssistPurpose purpose, JsonNode maskedInput, Guard guard);

    /**
     * {@code GET /api/import/ai/assist/status}: which provider answers ({@code OFF} when the importer has none).
     *
     * @throws AssistException {@code AI_UNAVAILABLE} when the importer cannot be asked
     */
    AssistMode status();

    /**
     * What the importer guard needs to double-check the payload (ROADMAP §5.7): a per-request salt, salted hashes of
     * every roster name form and record book, and the placeholders and pseudonyms that are allowed to look like
     * initials or names.
     */
    record Guard(String salt, List<String> hashes, List<String> allowlist) {

        public Guard {
            Objects.requireNonNull(salt, "salt");
            hashes = List.copyOf(hashes);
            allowlist = List.copyOf(allowlist);
        }
    }

    /** The provider's answer (still masked) and who gave it: {@code LIVE} or {@code DEMO}. */
    record Answer(JsonNode output, AssistMode mode) {

        public Answer {
            Objects.requireNonNull(output, "output");
            Objects.requireNonNull(mode, "mode");
        }
    }
}
