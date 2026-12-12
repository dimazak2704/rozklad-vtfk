package ua.vtc.rozklad.importer.config;

import static org.assertj.core.api.Assertions.assertThat;

import jakarta.validation.Validation;
import jakarta.validation.Validator;
import java.io.IOException;
import java.math.BigDecimal;
import java.time.Duration;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.springframework.boot.context.properties.bind.Binder;
import org.springframework.boot.env.YamlPropertySourceLoader;
import org.springframework.core.env.StandardEnvironment;
import org.springframework.core.io.ClassPathResource;
import ua.vtc.rozklad.importer.ai.AiPurpose;

/**
 * The shipped {@code app.ai} configuration (D-F4): every assist purpose has its model and effort, every model it can
 * be billed for has a price (the daily budget must not fall back to the guess), the server-side fallback is never
 * sent to Haiku 5.5, and the coursework import purposes keep the global models.
 */
class AiPropertiesBindingTest {

    private static final Validator VALIDATOR = Validation.buildDefaultValidatorFactory().getValidator();

    @Test
    void theShippedConfigurationCoversEveryAssistPurpose() throws IOException {
        AiProperties properties = shipped();

        assertThat(VALIDATOR.validate(properties)).isEmpty();
        for (AiPurpose purpose : AiPurpose.values()) {
            if (!purpose.assist()) {
                assertThat(properties.purpose(purpose)).as("coursework %s keeps its model", purpose).isEmpty();
                continue;
            }
            AiProperties.PurposeSettings settings = properties.purpose(purpose).orElseThrow();
            assertThat(settings.model()).as("%s model", purpose).startsWith("claude-");
            assertThat(settings.effort()).as("%s effort", purpose).isIn("low", "medium");
            assertThat(properties.prices()).as("%s is priced", purpose).containsKey(settings.model());
            assertThat(settings.model()).as("Opus is only the eval ceiling").isNotEqualTo("claude-opus-5-5");
        }
        assertThat(properties.serverFallbackModels()).containsExactly("claude-sonnet-5-5", "claude-opus-5-5");
        assertThat(properties.serverFallback("claude-haiku-5-5")).isFalse();
        // цілі резервного переходу оплачуються за своєю ціною, а не за default-price
        assertThat(properties.prices()).containsKeys("claude-sonnet-5", "claude-opus-5", "claude-opus-4-8");
        // ядро чекає 30 с: імпортер здається раніше й відповідає помилкою, а не обірваним з'єднанням (хвиля 1f)
        assertThat(properties.assistTimeout()).isEqualTo(Duration.ofSeconds(25))
                .isLessThan(Duration.ofSeconds(30)).isGreaterThan(properties.interactiveTimeout());
    }

    @Test
    void theAssistTimeoutHasADefaultWhenNotConfigured() {
        AiProperties properties = new AiProperties("", "fake", null, "claude-haiku-5-5", "claude-sonnet-5-5",
                BigDecimal.ONE, Duration.ofSeconds(1), 0, "low", "medium", 16000, Map.of(),
                new AiProperties.ModelPrice(BigDecimal.ONE, BigDecimal.ONE, null, null, null), null, false,
                Map.of(), null);

        assertThat(properties.assistTimeout()).isEqualTo(AiProperties.DEFAULT_ASSIST_TIMEOUT);
    }

    @Test
    void aWrongEffortIsRejected() {
        AiProperties properties = new AiProperties("", "fake", null, "claude-haiku-5-5", "claude-sonnet-5-5",
                BigDecimal.ONE, Duration.ofSeconds(1), 0, "low", "medium", 16000, Map.of(),
                new AiProperties.ModelPrice(BigDecimal.ONE, BigDecimal.ONE, null, null, null), null, false,
                Map.of(AiPurpose.NL_QUERY, new AiProperties.PurposeSettings("claude-sonnet-5-5", "fast", 100L)), null);

        assertThat(VALIDATOR.validate(properties)).extracting(v -> v.getPropertyPath().toString())
                .anyMatch(path -> path.contains("effort")).anyMatch(path -> path.contains("maxTokens"));
    }

    private static AiProperties shipped() throws IOException {
        StandardEnvironment environment = new StandardEnvironment();
        new YamlPropertySourceLoader().load("application", new ClassPathResource("application.yml"))
                .forEach(source -> environment.getPropertySources().addLast(source));
        return Binder.get(environment).bind("app.ai", AiProperties.class).get();
    }
}
