package ua.vtc.rozklad.auth.claim;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpSession;
import java.time.Duration;
import java.time.Instant;
import java.util.Optional;
import java.util.UUID;

/**
 * The claim code a browser entered on {@code /claim}, kept in its sign-in session until the next Google sign-in
 * (ROADMAP §5.8). Only the ticket id is stored (two plain attributes, so Spring Session JDBC serialises nothing of
 * ours); the code itself never is. The session id changes on sign-in, the attributes move with it.
 */
public final class ClaimSession {

    static final String TICKET = "auth.claimTicketId";
    static final String STARTED_AT = "auth.claimStartedAt";

    private ClaimSession() {
    }

    static void remember(HttpSession session, UUID ticketId, Instant now) {
        session.setAttribute(TICKET, ticketId.toString());
        session.setAttribute(STARTED_AT, now.toEpochMilli());
    }

    /** Forgets the pending code of this browser, if any. */
    public static void forget(HttpSession session) {
        session.removeAttribute(TICKET);
        session.removeAttribute(STARTED_AT);
    }

    /** The pending ticket of the request's session if it is younger than {@code lifetime}; nothing is removed. */
    public static Optional<UUID> pending(HttpServletRequest request, Duration lifetime, Instant now) {
        HttpSession session = request.getSession(false);
        if (session == null || !(session.getAttribute(TICKET) instanceof String id)
                || !(session.getAttribute(STARTED_AT) instanceof Long startedAt)) {
            return Optional.empty();
        }
        if (Instant.ofEpochMilli(startedAt).plus(lifetime).isBefore(now)) {
            return Optional.empty();
        }
        try {
            return Optional.of(UUID.fromString(id));
        } catch (IllegalArgumentException malformed) {
            return Optional.empty();
        }
    }

    /** {@link #pending} and then forgets it: a Google sign-in consumes the code whatever the outcome. */
    public static Optional<UUID> take(HttpServletRequest request, Duration lifetime, Instant now) {
        Optional<UUID> pending = pending(request, lifetime, now);
        HttpSession session = request.getSession(false);
        if (session != null) {
            forget(session);
        }
        return pending;
    }
}
