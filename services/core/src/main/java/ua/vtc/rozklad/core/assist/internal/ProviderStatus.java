package ua.vtc.rozklad.core.assist.internal;

import java.time.Clock;
import java.time.Instant;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;
import ua.vtc.rozklad.core.assist.AssistException;
import ua.vtc.rozklad.core.assist.AssistMode;

/**
 * The importer's provider mode ({@code LIVE}, {@code DEMO}, {@code OFF}), cached: {@code GET /api/capabilities} is
 * called on every page load and must not wait for the importer each time. A known mode is reused for
 * {@code app.assist.status-ttl}; an unreachable importer counts as {@code OFF} for {@code status-failure-ttl} but is
 * not «known off», so a real call is still tried. Every answer also refreshes the mode.
 */
@Component
class ProviderStatus {

    private static final Logger log = LoggerFactory.getLogger(ProviderStatus.class);

    private final AssistGateway gateway;
    private final AssistProperties properties;
    private final Clock clock;
    private volatile Snapshot snapshot;

    ProviderStatus(AssistGateway gateway, AssistProperties properties, Clock clock) {
        this.gateway = gateway;
        this.properties = properties;
        this.clock = clock;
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
        if (current != null && !stale(current)) {
            return current;
        }
        synchronized (this) {
            current = snapshot;
            if (current != null && !stale(current)) {
                return current;
            }
            try {
                current = new Snapshot(gateway.status(), true, clock.instant());
            } catch (AssistException e) {
                log.info("AI provider mode unknown: {}", e.code());
                current = new Snapshot(AssistMode.OFF, false, clock.instant());
            }
            snapshot = current;
            return current;
        }
    }

    private boolean stale(Snapshot current) {
        Instant until = current.at().plus(current.known() ? properties.statusTtl() : properties.statusFailureTtl());
        return !clock.instant().isBefore(until);
    }

    private record Snapshot(AssistMode mode, boolean known, Instant at) {
    }
}
