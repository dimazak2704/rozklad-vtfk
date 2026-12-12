package ua.vtc.rozklad.auth.claim;

import java.time.Instant;
import java.util.UUID;

/**
 * A registered claim code. {@link #state} is derived: used and revoked are final, an open ticket past
 * {@code expiresAt} is expired.
 */
public record ClaimTicket(
        UUID id,
        UUID accountId,
        String displayName,
        String studentHint,
        String groupCode,
        String emailDomain,
        Instant expiresAt,
        Instant revokedAt,
        Instant usedAt) {

    public enum State { OPEN, USED, REVOKED, EXPIRED }

    public State state(Instant now) {
        if (usedAt != null) {
            return State.USED;
        }
        if (revokedAt != null) {
            return State.REVOKED;
        }
        return now.isBefore(expiresAt) ? State.OPEN : State.EXPIRED;
    }
}
