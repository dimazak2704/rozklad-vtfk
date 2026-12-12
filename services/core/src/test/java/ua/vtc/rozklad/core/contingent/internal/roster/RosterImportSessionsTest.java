package ua.vtc.rozklad.core.contingent.internal.roster;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import ua.vtc.rozklad.core.support.TestClock;

/** Kept imports: owner only, sliding life, limits per owner and in all. */
class RosterImportSessionsTest {

    private final TestClock clock = new TestClock();
    private Instant now = Instant.parse("2026-11-20T08:00:00Z");
    private final RosterImportSessions<String> sessions = new RosterImportSessions<>(clock);

    {
        clock.stopAt(now);
    }

    private void advance(Duration duration) {
        now = now.plus(duration);
        clock.stopAt(now);
    }

    private final UUID admin = UUID.randomUUID();
    private final UUID other = UUID.randomUUID();

    @Test
    void onlyTheOwnerSeesAnImport() {
        UUID id = sessions.put(admin, "файл");

        assertThat(sessions.get(id, admin)).contains("файл");
        assertThat(sessions.get(id, other)).isEmpty();
        sessions.remove(id, other);
        assertThat(sessions.get(id, admin)).isPresent();
        sessions.remove(id, admin);
        assertThat(sessions.get(id, admin)).isEmpty();
    }

    @Test
    void lifeSlidesWithUseAndEndsAfterThirtyIdleMinutes() {
        UUID id = sessions.put(admin, "файл");
        advance(Duration.ofMinutes(29));
        assertThat(sessions.get(id, admin)).isPresent();
        advance(Duration.ofMinutes(29));
        assertThat(sessions.get(id, admin)).isPresent();
        advance(Duration.ofMinutes(30));
        assertThat(sessions.get(id, admin)).isEmpty();
        assertThat(sessions.size()).isZero();
    }

    @Test
    void updateReplacesTheValueForTheOwnerOnly() {
        UUID id = sessions.put(admin, "v1");

        assertThat(sessions.update(id, other, value -> "чуже")).isEmpty();
        assertThat(sessions.update(id, admin, value -> value + "+")).contains("v1+");
        assertThat(sessions.get(id, admin)).contains("v1+");
    }

    @Test
    void keepsAtMostThreePerOwnerAndTwentyInAll() {
        List<UUID> mine = new ArrayList<>();
        for (int i = 0; i < 4; i++) {
            mine.add(sessions.put(admin, "мій " + i));
            advance(Duration.ofSeconds(1));
        }
        assertThat(sessions.get(mine.getFirst(), admin)).isEmpty();
        assertThat(sessions.get(mine.get(3), admin)).isPresent();

        for (int i = 0; i < RosterImportSessions.MAX_TOTAL + 5; i++) {
            sessions.put(UUID.randomUUID(), "інший " + i);
            advance(Duration.ofSeconds(1));
        }
        assertThat(sessions.size()).isEqualTo(RosterImportSessions.MAX_TOTAL);
    }
}
