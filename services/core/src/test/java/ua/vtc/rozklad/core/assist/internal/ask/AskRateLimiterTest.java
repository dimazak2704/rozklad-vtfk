package ua.vtc.rozklad.core.assist.internal.ask;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.Test;

/** A sliding hour per account; other accounts and an expired window are not affected. */
class AskRateLimiterTest {

    private final AtomicReference<Instant> now = new AtomicReference<>(Instant.parse("2026-11-20T08:00:00Z"));
    private final Clock clock = new Clock() {
        @Override
        public ZoneOffset getZone() {
            return ZoneOffset.UTC;
        }

        @Override
        public Clock withZone(java.time.ZoneId zone) {
            return this;
        }

        @Override
        public Instant instant() {
            return now.get();
        }
    };

    @Test
    void theWindowSlidesPerAccount() {
        AskRateLimiter limiter = new AskRateLimiter(new AskProperties(2, 500, 2000, 20), clock);
        UUID teacher = UUID.randomUUID();
        UUID other = UUID.randomUUID();

        assertThat(limiter.acquire(teacher)).isEmpty();
        now.set(now.get().plus(Duration.ofMinutes(10)));
        assertThat(limiter.acquire(teacher)).isEmpty();
        assertThat(limiter.acquire(teacher)).hasValue(Duration.ofMinutes(50).toSeconds() + 1);
        assertThat(limiter.acquire(other)).isEmpty();

        now.set(now.get().plus(Duration.ofMinutes(50)));
        assertThat(limiter.acquire(teacher)).as("the first call left the window").isEmpty();
        assertThat(limiter.acquire(teacher)).isPresent();
    }

    @Test
    void aCallerWithoutAnAccountIdIsRefused() {
        AskRateLimiter limiter = new AskRateLimiter(new AskProperties(5, 500, 2000, 20), clock);
        assertThat(limiter.acquire(null)).isPresent();
    }
}
