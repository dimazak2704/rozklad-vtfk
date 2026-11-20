package ua.vtc.rozklad.importer.ai;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.math.BigDecimal;
import java.time.Duration;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.springframework.mock.env.MockEnvironment;
import ua.vtc.rozklad.importer.config.AiProperties;

/** Provider choice (ROADMAP §5.7, DEC-35). */
class AiConfigTest {

    @Test
    void aKeyMeansTheRealProviderEvenWithTheDemoFlag() throws Exception {
        AiExtractionPort port = AiConfig.choose(properties("anthropic", "sk-test-not-real", true), false);

        assertThat(port).isInstanceOf(AnthropicAiAdapter.class);
        assertThat(port.provider()).isEqualTo(AiProvider.ANTHROPIC);
        assertThat(port.provider().mode()).isEqualTo("LIVE");
        ((AutoCloseable) port).close();
    }

    @Test
    void noKeyWithTheDemoFlagMeansTheDemo() {
        AiExtractionPort port = AiConfig.choose(properties("anthropic", "", true), false);

        assertThat(port).isInstanceOf(DemoAiAdapter.class);
        assertThat(port.provider().mode()).isEqualTo("DEMO");
        assertThat(port.available()).isFalse();
        assertThat(port.available(AiPurpose.STUDENT_LIST_LAYOUT)).isTrue();
        assertThat(port.available(AiPurpose.ABSENCE_TEXT)).isFalse();
    }

    @Test
    void noKeyWithoutTheFlagMeansDisabled() {
        AiExtractionPort port = AiConfig.choose(properties("anthropic", null, false), false);

        assertThat(port).isInstanceOf(DisabledAiAdapter.class);
        assertThat(port.provider().mode()).isEqualTo("OFF");
        assertThat(port.available(AiPurpose.TEXT_DRAFT)).isFalse();
    }

    @Test
    void theDemoIsRefusedInProduction() {
        assertThatThrownBy(() -> AiConfig.choose(properties("anthropic", " ", true), true))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("APP_AI_DEMO_FALLBACK");
        assertThat(AiConfig.choose(properties("anthropic", "", false), true)).isInstanceOf(DisabledAiAdapter.class);
    }

    @Test
    void theBeanSeesProductionThroughTheEnvironment() {
        MockEnvironment prod = new MockEnvironment().withProperty("app.auth.issuer", "https://rozklad.example.edu.ua/auth");

        assertThatThrownBy(() -> new AiConfig().aiExtractionPort(properties("anthropic", "", true), prod))
                .isInstanceOf(IllegalStateException.class);
        assertThat(new AiConfig().aiExtractionPort(properties("anthropic", "", true),
                new MockEnvironment().withProperty("app.auth.issuer", "http://localhost:8088/auth")))
                .isInstanceOf(DemoAiAdapter.class);
    }

    @Test
    void fakeIsForTestsAndUnknownProvidersStopTheStart() {
        assertThat(AiConfig.choose(properties("fake", "", true), false)).isInstanceOf(FakeAiAdapter.class);
        assertThatThrownBy(() -> AiConfig.choose(properties("openai", "", false), false))
                .hasMessageContaining("Unknown app.ai.provider");
    }

    private static AiProperties properties(String provider, String key, boolean demoFallback) {
        return new AiProperties(key, provider, null, "claude-haiku-5-5", "claude-sonnet-5-5", new BigDecimal("2.00"),
                Duration.ofSeconds(30), 0, "low", "medium", 4096, Map.of(),
                new AiProperties.ModelPrice(BigDecimal.TEN, BigDecimal.TEN, null, null, null), null, demoFallback);
    }
}
