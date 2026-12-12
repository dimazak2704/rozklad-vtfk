package ua.vtc.rozklad.importer.ai;

/**
 * Port to a model that returns structured JSON for documents and text. Adapters: Anthropic (real
 * calls through the official SDK), demo (sample answers of the stand for the assist purposes), fake (scripted
 * answers), disabled (no API key). Prompts, schemas, budget and usage accounting live in
 * {@link AiExtractionService}, not in adapters.
 */
public interface AiExtractionPort {

    /**
     * @throws AiUnavailableException when the provider cannot be reached or is not configured
     * @throws AiExtractionException  when the provider rejects the request
     */
    AiResponse complete(AiRequest request);

    /**
     * Whether document and text extraction can succeed at all (an API key is configured or the fake is active). The
     * demo provider answers only the assist purposes, so it says {@code false} here: import jobs and the bot keep
     * their rule-based paths instead of receiving sample data.
     */
    boolean available();

    /** Whether a call of this purpose can succeed. */
    default boolean available(AiPurpose purpose) {
        return available();
    }

    AiProvider provider();

    /**
     * Prepares the provider client after start-up without a paid call (connection, TLS, the SDK's classes), so the
     * first real call someone waits for is not the slow one. Never throws; adapters without a remote do nothing.
     *
     * @param models the model ids the assist purposes use
     */
    default void warmUp(java.util.Collection<String> models) {
    }
}
