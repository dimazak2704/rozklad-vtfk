package ua.vtc.rozklad.core.assist;

import java.util.Map;
import java.util.Optional;
import java.util.UUID;

/**
 * Entry point of AI help for other modules (curator, reports, rating, the SPIs of journal and contingent): every call
 * is masked against the roster of the caller's scope before it leaves core (ROADMAP §5.7). The facade checks the
 * purpose switch and the provider; access to the data is the caller's job (it chose the scope and the input).
 * <p>
 * Never call it inside a database transaction: {@link #ask} waits for the importer (up to 30 s, {@code app.assist.timeout}).
 */
public interface AssistFacade {

    /** How the purpose answers now: {@code OFF} when switched off or the importer has no provider. */
    AssistMode mode(AssistPurpose purpose);

    /** {@link #mode} of every purpose (for {@code GET /api/capabilities}). */
    Map<AssistPurpose, AssistMode> modes();

    /**
     * Masks the input, asks the importer's assist endpoint, checks the answer and puts names back.
     *
     * @throws AssistException {@code AI_DISABLED} (503), {@code AI_UNAVAILABLE} (503), {@code AI_BUDGET_EXCEEDED}
     *                         (429), {@code AI_PAYLOAD_REJECTED} (422), {@code AI_ANSWER_INVALID} (502)
     */
    AssistAnswer ask(AssistRequest request);

    /** A kept suggestion of the owner; empty when missing, expired or someone else's. */
    Optional<StoredSuggestion> suggestion(UUID id, UUID ownerAccountId);

    /** The newest unexpired suggestion of the purpose with the scope key (shared ones such as the group pulse). */
    Optional<StoredSuggestion> latestSuggestion(AssistPurpose purpose, String scopeKey);
}
