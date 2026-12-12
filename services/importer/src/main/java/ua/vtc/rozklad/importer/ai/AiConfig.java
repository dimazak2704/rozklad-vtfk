package ua.vtc.rozklad.importer.ai;

import com.anthropic.client.AnthropicClient;
import com.anthropic.client.okhttp.AnthropicOkHttpClient;
import java.time.Duration;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.env.Environment;
import ua.vtc.rozklad.importer.config.AiProperties;
import ua.vtc.rozklad.importer.config.StandClock;

/**
 * Chooses the AI adapter (ROADMAP §5.7): {@code fake} → {@link FakeAiAdapter}; {@code anthropic} with a key →
 * {@link AnthropicAiAdapter}; {@code anthropic} without a key and {@code app.ai.demo-fallback=true} →
 * {@link DemoAiAdapter} (the diploma stand; refused in production, DEC-35); otherwise {@link DisabledAiAdapter}.
 */
@Configuration(proxyBeanMethods = false)
public class AiConfig {

    private static final Logger log = LoggerFactory.getLogger(AiConfig.class);

    @Bean
    AiExtractionPort aiExtractionPort(AiProperties properties, Environment environment) {
        return choose(properties, StandClock.isProduction(environment));
    }

    static AiExtractionPort choose(AiProperties properties, boolean production) {
        if (AiProperties.PROVIDER_FAKE.equals(properties.provider())) {
            log.warn("AI provider is FAKE: answers come only from scripted test data");
            return new FakeAiAdapter();
        }
        if (!AiProperties.PROVIDER_ANTHROPIC.equals(properties.provider())) {
            throw new IllegalStateException("Unknown app.ai.provider: " + properties.provider());
        }
        if (!properties.hasApiKey()) {
            if (properties.demoFallback()) {
                if (production) {
                    throw new IllegalStateException("APP_AI_DEMO_FALLBACK is set in production: the demo AI answers "
                            + "with samples and is for the development stand only. Unset it or set ANTHROPIC_API_KEY.");
                }
                log.warn("ANTHROPIC_API_KEY is empty and the demo fallback is on: assist purposes answer with "
                        + "labelled demo samples (cost 0); import extraction stays disabled");
                return new DemoAiAdapter();
            }
            log.info("ANTHROPIC_API_KEY is empty: AI extraction is disabled, deterministic parsers still work");
            return new DisabledAiAdapter();
        }
        AnthropicOkHttpClient.Builder builder = AnthropicOkHttpClient.builder()
                .apiKey(properties.apiKey())
                .timeout(properties.timeout())
                .maxRetries(properties.maxRetries());
        if (properties.baseUrl() != null && !properties.baseUrl().isBlank()) {
            builder.baseUrl(properties.baseUrl());
        }
        AnthropicClient client = builder.build();
        log.info("AI extraction via Anthropic: text model {}, vision model {}, per purpose {}, server-side "
                + "refusal fallback for {}", properties.modelText(), properties.modelVision(), properties.purposes(),
                properties.serverFallbackModels());
        return new ClosingAnthropicAdapter(client, properties.interactiveTimeout(), properties.assistTimeout());
    }

    /** Closes the SDK client (HTTP pool) together with the context. */
    static final class ClosingAnthropicAdapter extends AnthropicAiAdapter implements AutoCloseable {

        private final AnthropicClient client;

        ClosingAnthropicAdapter(AnthropicClient client, Duration interactiveTimeout, Duration assistTimeout) {
            super(client, interactiveTimeout, assistTimeout);
            this.client = client;
        }

        @Override
        public void close() {
            client.close();
        }
    }
}
