package ua.vtc.rozklad.core.classroom.internal.gateway;

import java.time.Duration;
import java.time.Instant;
import java.util.Objects;

/** A short-lived Google access token and when it stops working. Its value is never logged or returned to clients. */
record AccessToken(String value, Instant expiresAt) {

    /** A token this close to its end is fetched again rather than used. */
    static final Duration MARGIN = Duration.ofSeconds(60);

    AccessToken {
        if (value == null || value.isBlank()) {
            throw new IllegalArgumentException("An access token needs a value");
        }
        Objects.requireNonNull(expiresAt, "expiresAt");
    }

    boolean usableAt(Instant now) {
        return now.plus(MARGIN).isBefore(expiresAt);
    }

    @Override
    public String toString() {
        return "AccessToken[expiresAt=" + expiresAt + "]";
    }
}
