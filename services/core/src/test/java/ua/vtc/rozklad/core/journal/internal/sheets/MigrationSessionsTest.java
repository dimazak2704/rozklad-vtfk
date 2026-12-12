package ua.vtc.rozklad.core.journal.internal.sheets;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.util.UUID;
import org.junit.jupiter.api.Test;

class MigrationSessionsTest {

    private static final UUID OWNER = UUID.randomUUID();
    private static final UUID OTHER = UUID.randomUUID();

    @Test
    void belongsToItsOwnerAndExpiresAfterTheLastUse() {
        MutableClock clock = new MutableClock();
        MigrationSessions<String> sessions = new MigrationSessions<>(clock, Duration.ofMinutes(30));
        UUID id = sessions.put(OWNER, "file");

        assertThat(sessions.get(id, OTHER)).isEmpty();
        clock.advance(Duration.ofMinutes(20));
        assertThat(sessions.get(id, OWNER)).contains("file");
        clock.advance(Duration.ofMinutes(20));
        assertThat(sessions.get(id, OWNER)).as("used 20 minutes ago").contains("file");
        clock.advance(Duration.ofMinutes(31));
        assertThat(sessions.get(id, OWNER)).isEmpty();
    }

    @Test
    void keepsAtMostThreePerOwnerDroppingTheLeastRecentlyUsed() {
        MutableClock clock = new MutableClock();
        MigrationSessions<Integer> sessions = new MigrationSessions<>(clock);
        UUID first = sessions.put(OWNER, 1);
        clock.advance(Duration.ofSeconds(1));
        UUID second = sessions.put(OWNER, 2);
        clock.advance(Duration.ofSeconds(1));
        sessions.put(OWNER, 3);
        clock.advance(Duration.ofSeconds(1));
        sessions.get(first, OWNER);
        clock.advance(Duration.ofSeconds(1));
        sessions.put(OWNER, 4);

        assertThat(sessions.get(second, OWNER)).isEmpty();
        assertThat(sessions.get(first, OWNER)).contains(1);
        assertThat(sessions.size()).isEqualTo(MigrationSessions.MAX_PER_OWNER);
        sessions.remove(first, OTHER);
        assertThat(sessions.get(first, OWNER)).contains(1);
        sessions.remove(first, OWNER);
        assertThat(sessions.get(first, OWNER)).isEmpty();
    }

    private static final class MutableClock extends java.time.Clock {

        private Instant now = Instant.parse("2026-11-20T08:00:00Z");

        void advance(Duration duration) {
            now = now.plus(duration);
        }

        @Override
        public ZoneId getZone() {
            return ZoneId.of("Europe/Kyiv");
        }

        @Override
        public java.time.Clock withZone(ZoneId zone) {
            return this;
        }

        @Override
        public Instant instant() {
            return now;
        }
    }
}
