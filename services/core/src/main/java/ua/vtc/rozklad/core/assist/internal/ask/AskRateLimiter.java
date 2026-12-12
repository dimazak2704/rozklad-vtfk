package ua.vtc.rozklad.core.assist.internal.ask;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayDeque;
import java.util.Deque;
import java.util.Map;
import java.util.OptionalLong;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import org.springframework.stereotype.Component;

/**
 * A sliding one-hour window of AI calls per account ({@link AskProperties#aiCallsPerHour}). In memory: core runs as
 * one instance, and a restart giving a user a fresh hour is harmless next to the importer's daily caps and budget,
 * which stay the hard limit. Accounts are staff only (TEACHER, ADMIN), so the map stays small; empty windows are
 * dropped.
 */
@Component
class AskRateLimiter {

    static final Duration WINDOW = Duration.ofHours(1);

    private final Map<UUID, Deque<Instant>> calls = new ConcurrentHashMap<>();
    private final AskProperties properties;
    private final Clock clock;

    AskRateLimiter(AskProperties properties, Clock clock) {
        this.properties = properties;
        this.clock = clock;
    }

    /**
     * Takes one call from the account's window.
     *
     * @return empty when allowed, otherwise the seconds until the oldest call leaves the window
     */
    OptionalLong acquire(UUID accountId) {
        if (accountId == null) {
            return OptionalLong.of(WINDOW.toSeconds());
        }
        Instant now = clock.instant();
        Instant since = now.minus(WINDOW);
        long[] wait = {-1};
        calls.compute(accountId, (id, window) -> {
            Deque<Instant> current = window == null ? new ArrayDeque<>() : window;
            while (!current.isEmpty() && !current.peekFirst().isAfter(since)) {
                current.pollFirst();
            }
            if (current.size() >= properties.aiCallsPerHour()) {
                wait[0] = Duration.between(since, current.peekFirst()).toSeconds() + 1;
            } else {
                current.addLast(now);
            }
            return current.isEmpty() ? null : current;
        });
        return wait[0] < 0 ? OptionalLong.empty() : OptionalLong.of(wait[0]);
    }
}
