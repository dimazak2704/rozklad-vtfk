package ua.vtc.rozklad.core.assist.internal;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;
import ua.vtc.rozklad.core.assist.AssistException;
import ua.vtc.rozklad.core.assist.AssistMode;
import ua.vtc.rozklad.core.assist.AssistPurpose;

/** {@link ProviderStatus}: the importer is asked once per TTL, a failure is retried sooner and is not «known off». */
class ProviderStatusTest {

    private final MutableClock clock = new MutableClock();
    private final CountingGateway gateway = new CountingGateway();
    private final ProviderStatus status = new ProviderStatus(gateway,
            new AssistProperties(Duration.ofDays(7), Duration.ofSeconds(10), Duration.ofSeconds(60),
                    Duration.ofSeconds(15), 100_000), clock);

    @Test
    void aKnownModeIsReusedUntilTheTtl() {
        gateway.mode = AssistMode.DEMO;
        assertThat(status.current()).isEqualTo(AssistMode.DEMO);
        gateway.mode = AssistMode.LIVE;
        clock.advance(Duration.ofSeconds(59));
        assertThat(status.current()).isEqualTo(AssistMode.DEMO);
        assertThat(gateway.calls).isEqualTo(1);
        clock.advance(Duration.ofSeconds(1));
        assertThat(status.current()).isEqualTo(AssistMode.LIVE);
        assertThat(gateway.calls).isEqualTo(2);
    }

    @Test
    void anUnreachableImporterIsOffForDisplayButNotKnownOff() {
        gateway.failure = AssistException.unavailable(null);
        assertThat(status.current()).isEqualTo(AssistMode.OFF);
        assertThat(status.knownOff()).isFalse();
        assertThat(gateway.calls).isEqualTo(1);
        gateway.failure = null;
        gateway.mode = AssistMode.LIVE;
        clock.advance(Duration.ofSeconds(15));
        assertThat(status.current()).isEqualTo(AssistMode.LIVE);
    }

    @Test
    void anImporterWithoutProviderIsKnownOff() {
        gateway.mode = AssistMode.OFF;
        assertThat(status.knownOff()).isTrue();
    }

    @Test
    void anAnswerRefreshesTheMode() {
        gateway.mode = AssistMode.OFF;
        assertThat(status.current()).isEqualTo(AssistMode.OFF);
        status.observed(AssistMode.LIVE);
        assertThat(status.current()).isEqualTo(AssistMode.LIVE);
        assertThat(status.knownOff()).isFalse();
        assertThat(gateway.calls).isEqualTo(1);
    }

    private static final class CountingGateway implements AssistGateway {
        AssistMode mode = AssistMode.LIVE;
        AssistException failure;
        int calls;

        @Override
        public Answer ask(AssistPurpose purpose, JsonNode maskedInput, Guard guard) {
            throw new UnsupportedOperationException();
        }

        @Override
        public AssistMode status() {
            calls++;
            if (failure != null) {
                throw failure;
            }
            return mode;
        }
    }

    private static final class MutableClock extends Clock {
        private Instant now = Instant.parse("2026-11-20T08:00:00Z");

        void advance(Duration duration) {
            now = now.plus(duration);
        }

        @Override
        public ZoneId getZone() {
            return ZoneId.of("Europe/Kyiv");
        }

        @Override
        public Clock withZone(ZoneId zone) {
            return this;
        }

        @Override
        public Instant instant() {
            return now;
        }
    }
}
