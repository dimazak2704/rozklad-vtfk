package ua.vtc.rozklad.auth.google.classroom;

import jakarta.servlet.http.HttpSession;
import java.io.Serial;
import java.io.Serializable;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Instant;
import java.util.Optional;
import java.util.UUID;

/**
 * A Classroom consent started from the SPA, kept in the browser's sign-in session (cookie {@code RZ_AUTH}, path
 * {@code /auth}, {@code SameSite=Lax}) until Google's redirect comes back. Binding it to the session means the
 * callback completes only in the browser that started it: an attacker cannot make someone else's browser finish a
 * consent for the attacker's account, nor attach the victim's Google grant to it. One consent per session; a new
 * start replaces the previous one.
 *
 * @param state    opaque value echoed by Google (CSRF of the redirect)
 * @param nonce    expected in the ID token
 * @param verifier PKCE code verifier (S256)
 */
record PendingConsent(String state, String nonce, String verifier, UUID accountId, String returnTo, Instant startedAt)
        implements Serializable {

    @Serial
    private static final long serialVersionUID = 1L;

    static final String ATTRIBUTE = PendingConsent.class.getName();

    void remember(HttpSession session) {
        session.setAttribute(ATTRIBUTE, this);
    }

    /** The consent of this session if {@code state} is its state; it is removed then (one use only). */
    static Optional<PendingConsent> take(HttpSession session, String state) {
        if (session == null || state == null
                || !(session.getAttribute(ATTRIBUTE) instanceof PendingConsent pending)) {
            return Optional.empty();
        }
        if (!MessageDigest.isEqual(pending.state().getBytes(StandardCharsets.US_ASCII),
                state.getBytes(StandardCharsets.US_ASCII))) {
            return Optional.empty();
        }
        session.removeAttribute(ATTRIBUTE);
        return Optional.of(pending);
    }

    @Override
    public String toString() {
        return "PendingConsent[accountId=" + accountId + ", startedAt=" + startedAt + "]";
    }
}
