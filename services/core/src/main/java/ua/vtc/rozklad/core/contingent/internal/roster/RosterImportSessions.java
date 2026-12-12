package ua.vtc.rozklad.core.contingent.internal.roster;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.function.UnaryOperator;

/**
 * Uploaded group lists between the preview and the apply, in memory only: the parsed file holds students' names and
 * is never written to the database or a log. An import lives {@value #TTL_MINUTES} minutes after its last use and
 * belongs to the account that uploaded it (another account gets «not found»). At most {@value #MAX_PER_OWNER} per
 * account and {@value #MAX_TOTAL} in all; the oldest is dropped first. A restart of core forgets them (the admin
 * uploads the file again).
 *
 * @param <T> the stored state
 */
public class RosterImportSessions<T> {

    static final int TTL_MINUTES = 30;
    static final int MAX_PER_OWNER = 3;
    static final int MAX_TOTAL = 20;

    private final Clock clock;
    private final Duration ttl;
    private final Map<UUID, Entry<T>> entries = new LinkedHashMap<>();

    public RosterImportSessions(Clock clock) {
        this(clock, Duration.ofMinutes(TTL_MINUTES));
    }

    RosterImportSessions(Clock clock, Duration ttl) {
        this.clock = clock;
        this.ttl = ttl;
    }

    private record Entry<T>(UUID owner, T value, Instant expiresAt, Instant touchedAt) {
    }

    /** Keeps a new import; returns its id. */
    public synchronized UUID put(UUID owner, T value) {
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

    /** The owner's import, its life extended; empty when unknown, expired or someone else's. */
    public synchronized Optional<T> get(UUID id, UUID owner) {
        Instant now = clock.instant();
        expire(now);
        Entry<T> entry = entries.get(id);
        if (entry == null || !entry.owner().equals(owner)) {
            return Optional.empty();
        }
        entries.put(id, new Entry<>(owner, entry.value(), now.plus(ttl), now));
        return Optional.of(entry.value());
    }

    /** Replaces the owner's import with {@code change(current)}; empty when it is not there. */
    public synchronized Optional<T> update(UUID id, UUID owner, UnaryOperator<T> change) {
        return get(id, owner).map(current -> {
            T next = change.apply(current);
            Entry<T> entry = entries.get(id);
            entries.put(id, new Entry<>(owner, next, entry.expiresAt(), entry.touchedAt()));
            return next;
        });
    }

    public synchronized void remove(UUID id, UUID owner) {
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
