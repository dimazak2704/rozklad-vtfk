package ua.vtc.rozklad.core.rating.internal.forecast;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.web.ErrorResponseException;
import ua.vtc.rozklad.core.rating.internal.extra.ExtraProblems;

/** {@link SimulationLimiter}: {@value SimulationLimiter#LIMIT} a minute per student, then 429 with Retry-After. */
class SimulationLimiterTest {

    private static final UUID STUDENT = UUID.fromString("00000000-0000-4000-8000-000000000001");
    private static final UUID OTHER = UUID.fromString("00000000-0000-4000-8000-000000000002");

    private Instant now = Instant.parse("2026-11-20T08:00:00Z");

    @Test
    void theLimitIsPerStudentAndPerMinute() {
        SimulationLimiter limiter = new SimulationLimiter(new MovableClock());
        for (int i = 0; i < SimulationLimiter.LIMIT; i++) {
            limiter.acquire(STUDENT);
        }
        now = now.plusSeconds(20);
        assertThatThrownBy(() -> limiter.acquire(STUDENT)).isInstanceOfSatisfying(ErrorResponseException.class,
                problem -> {
                    assertThat(problem.getStatusCode()).isEqualTo(HttpStatus.TOO_MANY_REQUESTS);
                    assertThat(problem.getBody().getProperties()).containsEntry("code", ExtraProblems.SIMULATION_LIMIT);
                    assertThat(problem.getHeaders().getFirst(HttpHeaders.RETRY_AFTER)).isEqualTo("40");
                });
        limiter.acquire(OTHER);

        now = now.plusSeconds(40);
        limiter.acquire(STUDENT);
    }

    private final class MovableClock extends Clock {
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
            return now;
        }
    }
}
