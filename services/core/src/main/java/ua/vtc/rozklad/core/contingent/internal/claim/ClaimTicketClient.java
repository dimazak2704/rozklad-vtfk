package ua.vtc.rozklad.core.contingent.internal.claim;

import java.time.Instant;
import java.util.Optional;
import java.util.UUID;

/**
 * Claim tickets in auth ({@code /internal/accounts/claim-tickets}, DEC-34): core registers the hash and the prepared
 * account, revokes, and reads whether a ticket was used. Auth never calls core.
 */
public interface ClaimTicketClient {

    /**
     * @throws Refused      auth refused with a stable code ({@code code-taken}, {@code account-is-staff}, …)
     * @throws Unavailable  auth could not be asked or answered something unexpected
     */
    void register(Ticket ticket, String actor);

    /** Revokes; an unknown ticket is fine (nothing to stop). */
    void revoke(UUID ticketId, String actor);

    /** The state auth knows ({@code OPEN | USED | REVOKED | EXPIRED}), empty for an unknown ticket. */
    Optional<String> state(UUID ticketId);

    /** What auth stores; {@code codeHash} is lower-case hex. */
    record Ticket(UUID id, String codeHash, UUID accountId, String displayName, String studentHint, String groupCode,
            String emailDomain, Instant expiresAt) {
    }

    /** A refusal of auth with its {@code code}. */
    final class Refused extends RuntimeException {

        private final String code;

        public Refused(String code) {
            super("auth refused the claim ticket: " + code);
            this.code = code;
        }

        public String code() {
            return code;
        }
    }

    final class Unavailable extends RuntimeException {

        public Unavailable(String message, Throwable cause) {
            super(message, cause);
        }
    }
}
