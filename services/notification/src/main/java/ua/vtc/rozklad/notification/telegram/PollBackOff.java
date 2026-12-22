package ua.vtc.rozklad.notification.telegram;

import java.time.Duration;
import java.util.concurrent.atomic.AtomicInteger;
import org.telegram.telegrambots.longpolling.interfaces.BackOff;

/**
 * The pause after a failed getUpdates (1 s, doubling to 30 s) and, with it, the health of long polling: the library
 * reports nothing but calls {@link #reset()} after every answered poll and {@link #nextBackOffMillis()} after every
 * failed one. Its own back-off starts to wait 15 minutes between polls once an outage has lasted 15 minutes.
 */
final class PollBackOff implements BackOff {

    /** One lost connection is ordinary for long polling; several failures in a row are not. */
    static final int FAILING_AFTER = 3;

    private static final long FIRST_MILLIS = Duration.ofSeconds(1).toMillis();
    private static final long MAX_MILLIS = Duration.ofSeconds(30).toMillis();

    private final AtomicInteger failures = new AtomicInteger();

    @Override
    public void reset() {
        failures.set(0);
    }

    @Override
    public long nextBackOffMillis() {
        int failed = failures.incrementAndGet();
        return Math.min(MAX_MILLIS, FIRST_MILLIS << Math.min(failed - 1, 10));
    }

    boolean failing() {
        return failures.get() >= FAILING_AFTER;
    }
}
