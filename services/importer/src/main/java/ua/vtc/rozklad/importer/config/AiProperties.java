package ua.vtc.rozklad.importer.config;

import jakarta.validation.Valid;
import jakarta.validation.constraints.DecimalMin;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import java.math.BigDecimal;
import java.time.Duration;
import java.util.EnumMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.ConstructorBinding;
import org.springframework.validation.annotation.Validated;
import ua.vtc.rozklad.importer.ai.AiPurpose;

/**
 * AI extraction settings ({@code app.ai.*}). An empty {@code apiKey} disables the Anthropic
 * adapter (deterministic parsers still work). The key is never logged.
 *
 * @param provider     {@code anthropic} (real calls) or {@code fake} (scripted answers for tests)
 * @param baseUrl      optional API base URL override (tests point it to a local stub)
 * @param effortText   output effort for text tasks (absence text, program hours)
 * @param effortVision output effort for photos and scans (orders, curriculum)
 * @param maxTokens    output token cap per call (thinking included)
 * @param prices       USD per million tokens by model id; {@code defaultPrice} for unknown models
 * @param interactiveTimeout timeout of a call someone waits for in the bot (parse-absence: the bot gives up
 *                     after 20 s); such calls are not retried. Default {@link #DEFAULT_INTERACTIVE_TIMEOUT}
 * @param demoFallback with provider {@code anthropic} and no key: answer the assist purposes with the labelled
 *                     deterministic demo samples instead of refusing (diploma stand, DEC-35; refused in production)
 * @param purposes     model, effort and token cap per purpose (D-F4, chosen by the eval in {@code docs/diploma/AI-EVAL.md});
 *                     a purpose without an entry uses its spec's values, then {@code model-text}/{@code effort-text}
 * @param serverFallbackModels models whose requests carry the server-side refusal fallback
 *                     ({@code fallbacks: "default"}, beta {@code server-side-fallback-2026-07-01}); Haiku 5.5 has no
 *                     server-side fallback and must not be listed. Default {@link #DEFAULT_SERVER_FALLBACK_MODELS}
 * @param assistTimeout timeout of an assist call for core (not retried). Core waits 30 s; the first call of a
 *                     schema after a deploy needs up to ~10 s at the provider alone (AI-EVAL.md «Cold start»), so
 *                     10 s failed it (wave 1f). Default {@link #DEFAULT_ASSIST_TIMEOUT}
 */
@Validated
@ConfigurationProperties("app.ai")
public record AiProperties(
        String apiKey,
        @NotBlank String provider,
        String baseUrl,
        @NotBlank String modelText,
        @NotBlank String modelVision,
        @NotNull @DecimalMin("0.00") BigDecimal dailyBudgetUsd,
        @NotNull Duration timeout,
        @Min(0) int maxRetries,
        @NotBlank @Pattern(regexp = EFFORT_PATTERN) String effortText,
        @NotBlank @Pattern(regexp = EFFORT_PATTERN) String effortVision,
        @Min(1024) long maxTokens,
        Map<String, @Valid ModelPrice> prices,
        @NotNull @Valid ModelPrice defaultPrice,
        Duration interactiveTimeout,
        boolean demoFallback,
        Map<AiPurpose, @Valid PurposeSettings> purposes,
        List<String> serverFallbackModels,
        Duration assistTimeout) {

    public static final String PROVIDER_ANTHROPIC = "anthropic";
    public static final String PROVIDER_FAKE = "fake";
    public static final Duration DEFAULT_INTERACTIVE_TIMEOUT = Duration.ofSeconds(10);
    public static final Duration DEFAULT_ASSIST_TIMEOUT = Duration.ofSeconds(25);
    public static final List<String> DEFAULT_SERVER_FALLBACK_MODELS = List.of("claude-sonnet-5-5", "claude-opus-5-5");
    /** Output effort levels of the Messages API. */
    public static final String EFFORT_PATTERN = "low|medium|high|xhigh|max";

    @ConstructorBinding
    public AiProperties {
        prices = prices == null ? Map.of() : Map.copyOf(prices);
        interactiveTimeout = interactiveTimeout == null ? DEFAULT_INTERACTIVE_TIMEOUT : interactiveTimeout;
        purposes = purposes == null || purposes.isEmpty() ? Map.of() : java.util.Collections.unmodifiableMap(
                new EnumMap<>(purposes));
        serverFallbackModels = serverFallbackModels == null ? DEFAULT_SERVER_FALLBACK_MODELS
                : List.copyOf(serverFallbackModels);
        assistTimeout = assistTimeout == null ? DEFAULT_ASSIST_TIMEOUT : assistTimeout;
    }

    /** Settings with the default assist timeout (tests, older call sites). */
    public AiProperties(String apiKey, String provider, String baseUrl, String modelText, String modelVision,
                        BigDecimal dailyBudgetUsd, Duration timeout, int maxRetries, String effortText,
                        String effortVision, long maxTokens, Map<String, ModelPrice> prices, ModelPrice defaultPrice,
                        Duration interactiveTimeout, boolean demoFallback, Map<AiPurpose, PurposeSettings> purposes,
                        List<String> serverFallbackModels) {
        this(apiKey, provider, baseUrl, modelText, modelVision, dailyBudgetUsd, timeout, maxRetries, effortText,
                effortVision, maxTokens, prices, defaultPrice, interactiveTimeout, demoFallback, purposes,
                serverFallbackModels, null);
    }

    /** Settings without per-purpose overrides and with the default fallback models (tests, older call sites). */
    public AiProperties(String apiKey, String provider, String baseUrl, String modelText, String modelVision,
                        BigDecimal dailyBudgetUsd, Duration timeout, int maxRetries, String effortText,
                        String effortVision, long maxTokens, Map<String, ModelPrice> prices, ModelPrice defaultPrice,
                        Duration interactiveTimeout, boolean demoFallback) {
        this(apiKey, provider, baseUrl, modelText, modelVision, dailyBudgetUsd, timeout, maxRetries, effortText,
                effortVision, maxTokens, prices, defaultPrice, interactiveTimeout, demoFallback, null, null, null);
    }

    /**
     * Model settings of one purpose; a {@code null} field keeps the next source (the spec, then the global setting).
     *
     * @param model     model id, for example {@code claude-sonnet-5-5}
     * @param effort    output effort ({@value #EFFORT_PATTERN})
     * @param maxTokens output token cap (thinking included)
     */
    public record PurposeSettings(String model, @Pattern(regexp = EFFORT_PATTERN) String effort,
                                  @Min(1024) Long maxTokens) {
    }

    /** The configured settings of {@code purpose}, if any. */
    public Optional<PurposeSettings> purpose(AiPurpose purpose) {
        return Optional.ofNullable(purposes.get(purpose));
    }

    /** Whether requests to {@code model} carry the server-side refusal fallback. */
    public boolean serverFallback(String model) {
        return model != null && serverFallbackModels.contains(model);
    }

    /**
     * Prices in USD per million tokens. Optional long-context tier: prompts longer than
     * {@code longContextThreshold} input tokens use the {@code long*} prices (Claude Haiku 5.5).
     */
    public record ModelPrice(@NotNull @DecimalMin("0.00") BigDecimal inputPerMtok,
                             @NotNull @DecimalMin("0.00") BigDecimal outputPerMtok,
                             Long longContextThreshold, BigDecimal longInputPerMtok, BigDecimal longOutputPerMtok) {
    }

    /** Real extraction is possible: the fake provider or a configured key (the demo answers only assist calls). */
    public boolean enabled() {
        return PROVIDER_FAKE.equals(provider) || hasApiKey();
    }

    public boolean hasApiKey() {
        return apiKey != null && !apiKey.isBlank();
    }

    public ModelPrice priceOf(String model) {
        return prices.getOrDefault(model, defaultPrice);
    }

    @Override
    public String toString() {
        return "AiProperties[apiKey=" + (apiKey != null && !apiKey.isBlank() ? "***" : "<empty>") + ", provider=" + provider
                + ", modelText=" + modelText + ", modelVision=" + modelVision + ", dailyBudgetUsd=" + dailyBudgetUsd
                + ", demoFallback=" + demoFallback + ", assistTimeout=" + assistTimeout + ", purposes=" + purposes + ", serverFallbackModels="
                + serverFallbackModels + "]";
    }
}
