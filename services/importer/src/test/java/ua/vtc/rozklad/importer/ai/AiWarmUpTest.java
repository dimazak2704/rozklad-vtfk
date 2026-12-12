package ua.vtc.rozklad.importer.ai;

import static org.assertj.core.api.Assertions.assertThat;

import java.math.BigDecimal;
import java.time.Duration;
import java.util.Collection;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.Test;
import ua.vtc.rozklad.importer.config.AiProperties;

/** The importer's warm-up after start-up (wave 1f): which models, only when the provider can call, switchable. */
class AiWarmUpTest {

    private static final AiProperties PROPERTIES = new AiProperties("", "anthropic", null, "claude-haiku-5-5",
            "claude-sonnet-5-5", BigDecimal.ONE, Duration.ofSeconds(1), 0, "low", "medium", 16000, Map.of(),
            new AiProperties.ModelPrice(BigDecimal.ONE, BigDecimal.ONE, null, null, null), null, false,
            Map.of(AiPurpose.STUDENT_LIST_LAYOUT, new AiProperties.PurposeSettings("claude-haiku-5-5", "low", 2000L),
                    AiPurpose.NL_QUERY, new AiProperties.PurposeSettings("claude-sonnet-5-5", "low", 2000L)),
            null);

    @Test
    void warmsTheTextModelAndTheAssistModelsOnce() {
        AiWarmUp warmUp = new AiWarmUp(new RecordingPort(true), PROPERTIES, true);

        assertThat(warmUp.models()).containsExactly("claude-haiku-5-5", "claude-sonnet-5-5");
    }

    @Test
    void runsInTheBackgroundWhenTheProviderCanCall() throws InterruptedException {
        RecordingPort port = new RecordingPort(true);

        new AiWarmUp(port, PROPERTIES, true).onReady();

        assertThat(port.done.await(5, TimeUnit.SECONDS)).isTrue();
        assertThat(port.warmed).containsExactly(List.of("claude-haiku-5-5", "claude-sonnet-5-5"));
    }

    @Test
    void doesNothingWhenSwitchedOffOrWithoutAProvider() throws InterruptedException {
        RecordingPort off = new RecordingPort(true);
        new AiWarmUp(off, PROPERTIES, false).onReady();
        RecordingPort disabled = new RecordingPort(false);
        new AiWarmUp(disabled, PROPERTIES, true).onReady();

        assertThat(off.done.await(300, TimeUnit.MILLISECONDS)).isFalse();
        assertThat(disabled.done.await(10, TimeUnit.MILLISECONDS)).isFalse();
    }

    private static final class RecordingPort implements AiExtractionPort {

        private final boolean available;
        final List<List<String>> warmed = new CopyOnWriteArrayList<>();
        final CountDownLatch done = new CountDownLatch(1);

        RecordingPort(boolean available) {
            this.available = available;
        }

        @Override
        public AiResponse complete(AiRequest request) {
            throw new AssertionError("the warm-up must not make a paid call");
        }

        @Override
        public boolean available() {
            return available;
        }

        @Override
        public AiProvider provider() {
            return AiProvider.ANTHROPIC;
        }

        @Override
        public void warmUp(Collection<String> models) {
            warmed.add(List.copyOf(models));
            done.countDown();
        }
    }
}
