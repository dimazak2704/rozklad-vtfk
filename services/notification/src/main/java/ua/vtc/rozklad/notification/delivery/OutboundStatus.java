package ua.vtc.rozklad.notification.delivery;

import java.util.List;

public enum OutboundStatus {
    /** Waiting for its first attempt (or deferred by the rate limiter). */
    QUEUED,
    /** Failed transiently, next attempt at {@code next_attempt_at}. */
    RETRYING,
    SENT,
    /** Permanently failed: rejected by Telegram, attempts exhausted, stale or chat unbound. */
    FAILED;

    static final List<OutboundStatus> PENDING = List.of(QUEUED, RETRYING);

    public boolean isPending() {
        return PENDING.contains(this);
    }
}
