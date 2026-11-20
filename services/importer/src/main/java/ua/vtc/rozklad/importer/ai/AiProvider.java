package ua.vtc.rozklad.importer.ai;

/**
 * Who answers AI calls ({@code AiConfig}), stored with every usage row ({@code ai_usage.provider}) and reported to
 * core as the mode of the assist API ({@code GET /api/import/ai/assist/status}).
 */
public enum AiProvider {
    /** The real Anthropic API (an API key is set). */
    ANTHROPIC("anthropic", "LIVE"),
    /** Deterministic sample answers of the stand without a key, labelled «Демо-ШІ», cost 0 (DEC-35). */
    DEMO("demo", "DEMO"),
    /** Scripted answers for tests; behaves like a live provider. */
    FAKE("fake", "LIVE"),
    /** No key and no demo: AI calls are refused, rule-based paths keep working. */
    DISABLED("disabled", "OFF");

    private final String id;
    private final String mode;

    AiProvider(String id, String mode) {
        this.id = id;
        this.mode = mode;
    }

    /** Lower-case id, as in {@code app.ai.provider} and {@code ai_usage.provider}. */
    public String id() {
        return id;
    }

    /** {@code LIVE}, {@code DEMO} or {@code OFF}: what core's capabilities and the web badge show. */
    public String mode() {
        return mode;
    }
}
