package ua.vtc.rozklad.auth.login;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.time.Duration;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.Test;
import org.springframework.security.crypto.password.PasswordEncoder;

/** At most {@code permits} password checks run at once; an attempt that cannot get one in time is refused. */
class BoundedPasswordEncoderTest {

    @Test
    void checksBeyondThePermitsWaitAndAreRefusedWhenTheWaitRunsOut() throws Exception {
        CountDownLatch release = new CountDownLatch(1);
        AtomicInteger running = new AtomicInteger();
        AtomicInteger most = new AtomicInteger();
        PasswordEncoder slow = new FakeEncoder() {
            @Override
            public boolean matches(CharSequence raw, String encoded) {
                most.accumulateAndGet(running.incrementAndGet(), Math::max);
                try {
                    release.await(5, TimeUnit.SECONDS);
                } catch (InterruptedException ex) {
                    Thread.currentThread().interrupt();
                }
                running.decrementAndGet();
                return true;
            }
        };
        var encoder = new BoundedPasswordEncoder(slow, 2, Duration.ofMillis(200));

        try (ExecutorService executor = Executors.newVirtualThreadPerTaskExecutor()) {
            Future<Boolean> first = executor.submit(() -> encoder.matches("a", "x"));
            Future<Boolean> second = executor.submit(() -> encoder.matches("b", "x"));
            while (running.get() < 2) {
                Thread.onSpinWait();
            }

            assertThatThrownBy(() -> encoder.matches("c", "x")).isInstanceOf(PasswordCheckBusyException.class);

            release.countDown();
            assertThat(first.get()).isTrue();
            assertThat(second.get()).isTrue();
        }
        assertThat(most.get()).isEqualTo(2);
        // дозволи повернулися: наступна перевірка проходить одразу
        assertThat(encoder.matches("d", "x")).isTrue();
    }

    @Test
    void hashingAndUpgradeChecksAreNotCapped() {
        var encoder = new BoundedPasswordEncoder(new FakeEncoder(), 1, Duration.ZERO);

        assertThat(encoder.encode("secret")).isEqualTo("hash:secret");
        assertThat(encoder.upgradeEncoding("hash:secret")).isFalse();
    }

    private static class FakeEncoder implements PasswordEncoder {
        @Override
        public String encode(CharSequence raw) {
            return "hash:" + raw;
        }

        @Override
        public boolean matches(CharSequence raw, String encoded) {
            return true;
        }
    }
}
