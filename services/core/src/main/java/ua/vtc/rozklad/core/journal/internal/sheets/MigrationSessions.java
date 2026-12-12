package ua.vtc.rozklad.core.journal.internal.sheets;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

/**
 * Uploaded Sheets journals between the preview and the apply, in memory only: the parsed file holds students' names
 * and grades and is never written to the database or a log. A preview lives {@value #TTL_MINUTES} minutes after its
 * last use and belongs to the account that uploaded it (another account gets «not found»). At most
 * {@value #MAX_PER_OWNER} per account and {@value #MAX_TOTAL} in all; the least recently used goes first. A restart
 * of core forgets them (the teacher uploads the file again).
 *
 * @param <T> the stored state
 */
final class MigrationSessions<T> {

    static final int TTL_MINUTES = 30;
    static final int MAX_PER_OWNER = 3;
    static final int MAX_TOTAL = 30;

    private final Clock clock;
    private final Duration ttl;
    private final Map<UUID, Entry<T>> entries = new LinkedHashMap<>();

    MigrationSessions(Clock clock) {
        this(clock, Duration.ofMinutes(TTL_MINUTES));
    }

    MigrationSessions(Clock clock, Duration ttl) {
        this.clock = clock;
        this.ttl = ttl;
    }

    private record Entry<T>(UUID owner, T value, Instant expiresAt, Instant touchedAt) {
    }

    synchronized UUID put(UUID owner, T value) {
        Instant now = clock.instant();
        expire(now);
        while (count(owner) >= MAX_PER_OWNER) {
            oldest(owner).ifPresent(entries::remove);
        }
        while (entries.size() >= MAX_TOTAL) {
            oldest(null).ifPresent(entries::remove);
        }
        UUID id = UUID.randomUUID();
        entries.put(id, new Entry<>(owner, value, now.plus(ttl), now));
        return id;
    }

    /** The owner's preview, its life extended; empty when unknown, expired or someone else's. */
    synchronized Optional<T> get(UUID id, UUID owner) {
        Instant now = clock.instant();
        expire(now);
        Entry<T> entry = entries.get(id);
        if (entry == null || !entry.owner().equals(owner)) {
            return Optional.empty();
        }
        entries.put(id, new Entry<>(owner, entry.value(), now.plus(ttl), now));
        return Optional.of(entry.value());
    }

    synchronized void remove(UUID id, UUID owner) {
        Entry<T> entry = entries.get(id);
        if (entry != null && entry.owner().equals(owner)) {
            entries.remove(id);
        }
    }

    synchronized int size() {
        expire(clock.instant());
        return entries.size();
    }

    private void expire(Instant now) {
        entries.values().removeIf(entry -> !now.isBefore(entry.expiresAt()));
    }

    private long count(UUID owner) {
        return entries.values().stream().filter(entry -> entry.owner().equals(owner)).count();
    }

    private Optional<UUID> oldest(UUID owner) {
        return entries.entrySet().stream()
                .filter(entry -> owner == null || entry.getValue().owner().equals(owner))
                .min(Comparator.comparing(entry -> entry.getValue().touchedAt()))
                .map(Map.Entry::getKey);
    }
}
