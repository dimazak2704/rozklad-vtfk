package ua.vtc.rozklad.core.assist.internal;

import java.time.Clock;
import java.time.Instant;
import java.util.concurrent.Executor;
import java.util.concurrent.atomic.AtomicBoolean;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;
import ua.vtc.rozklad.core.assist.AssistException;
import ua.vtc.rozklad.core.assist.AssistMode;

/**
 * The importer's provider mode ({@code LIVE}, {@code DEMO}, {@code OFF}), cached: {@code GET /api/capabilities} is
 * called on every page load and must not wait for the importer each time. A known mode is reused for
 * {@code app.assist.status-ttl}; an unreachable importer counts as {@code OFF} for {@code status-failure-ttl} but is
 * not «known off», so a real call is still tried. Every answer also refreshes the mode.
 * <p>
 * Only the very first read waits for the importer. After that an expired mode is still answered while one
 * background refresh asks the importer, so a hanging importer never holds page loads for the client timeout.
 */
@Component
class ProviderStatus {

    private static final Logger log = LoggerFactory.getLogger(ProviderStatus.class);

    private final AssistGateway gateway;
    private final AssistProperties properties;
    private final Clock clock;
    private final Executor refresher;
    private final AtomicBoolean refreshing = new AtomicBoolean();
    private volatile Snapshot snapshot;

    @Autowired
    ProviderStatus(AssistGateway gateway, AssistProperties properties, Clock clock) {
        this(gateway, properties, clock, task -> Thread.ofVirtual().name("assist-provider-status").start(task));
    }

    /** {@code refresher} runs the background refresh of an expired mode (tests pass a direct one). */
    ProviderStatus(AssistGateway gateway, AssistProperties properties, Clock clock, Executor refresher) {
        this.gateway = gateway;
        this.properties = properties;
        this.clock = clock;
        this.refresher = refresher;
    }

    /** The mode for display: {@code OFF} while the importer cannot be asked. */
    AssistMode current() {
        return fresh().mode();
    }

    /** {@code true} only when the importer itself said it has no provider. */
    boolean knownOff() {
        Snapshot current = fresh();
        return current.known() && current.mode() == AssistMode.OFF;
    }

    /** A provider just answered: {@code LIVE} or {@code DEMO} is known now. */
    void observed(AssistMode mode) {
        snapshot = new Snapshot(mode, true, clock.instant());
    }

    private Snapshot fresh() {
        Snapshot current = snapshot;
        if (current == null) {
            return first();
        }
        if (stale(current) && refreshing.compareAndSet(false, true)) {
            try {
                refresher.execute(this::refreshInBackground);
            } catch (RuntimeException rejected) {
                refreshing.set(false);
                log.warn("AI provider mode refresh not started", rejected);
            }
        }
        // старий режим, поки фонове оновлення не прийде (прямий виконавець у тестах — уже новий)
        return snapshot;
    }

    /** No mode yet (just started): this read waits, and parallel ones wait for the same answer. */
    private synchronized Snapshot first() {
        Snapshot current = snapshot;
        if (current == null) {
            current = ask();
            snapshot = current;
        }
        return current;
    }

    private void refreshInBackground() {
        try {
            snapshot = ask();
        } finally {
            refreshing.set(false);
        }
    }

    private Snapshot ask() {
        try {
            return new Snapshot(gateway.status(), true, clock.instant());
        } catch (AssistException e) {
            log.info("AI provider mode unknown: {}", e.code());
            return new Snapshot(AssistMode.OFF, false, clock.instant());
        } catch (RuntimeException unexpected) {
            log.warn("AI provider mode unknown", unexpected);
            return new Snapshot(AssistMode.OFF, false, clock.instant());
        }
    }

    private boolean stale(Snapshot current) {
        Instant until = current.at().plus(current.known() ? properties.statusTtl() : properties.statusFailureTtl());
        return !clock.instant().isBefore(until);
    }

    private record Snapshot(AssistMode mode, boolean known, Instant at) {
    }
}
