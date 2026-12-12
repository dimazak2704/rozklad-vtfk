package ua.vtc.rozklad.core.assist.internal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;

import java.time.Clock;
import java.time.Duration;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;
import ua.vtc.rozklad.core.assist.AssistException;
import ua.vtc.rozklad.core.assist.AssistMode;
import ua.vtc.rozklad.core.assist.AssistPurpose;

/**
 * The warm-up after start-up (wave 1f: the first AI call after a deploy took over 40 s): one free mode request in
 * the background, never an AI call, never a failure; and the timeouts that replaced core's 10 s.
 */
class AssistWarmUpTest {

    private static final AssistProperties ON = new AssistProperties(Duration.ofDays(7), Duration.ofSeconds(30),
            Duration.ofSeconds(60), Duration.ofSeconds(15), 100_000, Duration.ofSeconds(5), true);

    @Test
    void asksTheImporterForItsModeOnceInTheBackground() throws InterruptedException {
        Gateway gateway = new Gateway(AssistMode.LIVE, null);
        AssistWarmUp warmUp = new AssistWarmUp(new ProviderStatus(gateway, ON, Clock.systemUTC()), ON);

        warmUp.onReady();

        assertThat(gateway.asked.await(5, TimeUnit.SECONDS)).isTrue();
        assertThat(gateway.statusCalls.get()).isEqualTo(1);
        assertThat(gateway.aiCalls.get()).isZero();
    }

    @Test
    void anUnreachableImporterOnlyMeansNoWarmUp() {
        Gateway gateway = new Gateway(null, AssistException.unavailable(null));
        AssistWarmUp warmUp = new AssistWarmUp(new ProviderStatus(gateway, ON, Clock.systemUTC(), Runnable::run), ON);

        assertThatCode(warmUp::warmUp).doesNotThrowAnyException();
        assertThat(gateway.statusCalls.get()).isEqualTo(1);
    }

    @Test
    void canBeSwitchedOff() throws InterruptedException {
        AssistProperties off = new AssistProperties(Duration.ofDays(7), Duration.ofSeconds(30),
                Duration.ofSeconds(60), Duration.ofSeconds(15), 100_000);
        Gateway gateway = new Gateway(AssistMode.LIVE, null);

        new AssistWarmUp(new ProviderStatus(gateway, off, Clock.systemUTC()), off).onReady();

        assertThat(gateway.asked.await(300, TimeUnit.MILLISECONDS)).isFalse();
        assertThat(off.warmUp()).isFalse();
        assertThat(off.statusTimeout()).isEqualTo(Duration.ofSeconds(5));
    }

    @Test
    void anAiCallWaitsLongerThanTheImportersOwnAssistTimeout() {
        // імпортер здається через 25 с (app.ai.assist-timeout) і відповідає помилкою, а не обірваним з'єднанням
        assertThat(ON.timeout()).isGreaterThan(Duration.ofSeconds(25));
        assertThat(ON.statusTimeout()).isLessThan(ON.timeout());
    }

    private static final class Gateway implements AssistGateway {

        private final AssistMode mode;
        private final RuntimeException failure;
        final AtomicInteger statusCalls = new AtomicInteger();
        final AtomicInteger aiCalls = new AtomicInteger();
        final CountDownLatch asked = new CountDownLatch(1);

        Gateway(AssistMode mode, RuntimeException failure) {
            this.mode = mode;
            this.failure = failure;
        }

        @Override
        public Answer ask(AssistPurpose purpose, JsonNode maskedInput, Guard guard) {
            aiCalls.incrementAndGet();
            throw new AssertionError("the warm-up must not make an AI call");
        }

        @Override
        public AssistMode status() {
            statusCalls.incrementAndGet();
            asked.countDown();
            if (failure != null) {
                throw failure;
            }
            return mode;
        }
    }
}
