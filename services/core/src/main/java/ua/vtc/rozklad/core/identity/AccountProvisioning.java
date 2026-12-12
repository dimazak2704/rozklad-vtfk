package ua.vtc.rozklad.core.identity;

import java.util.Collection;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import ua.vtc.rozklad.core.shared.security.Roles;

/**
 * Creates, disables and enables sign-in accounts in {@code auth} for other modules (the contingent provisions student
 * accounts with it, lane 1-3a). Role-agnostic: the caller names the role and owns the business rules (who may get an
 * account, DEC-15 staff checks, the lifecycle of DEC-20); this port only speaks to {@code auth}.
 *
 * <p>Every method that has to ask {@code auth} throws {@link org.springframework.web.ErrorResponseException} 503 when
 * {@code auth} cannot be reached or refuses the service token. No method holds a database lock: call them outside the
 * caller's write transaction.
 */
public interface AccountProvisioning {

    /** The roles a person's account may get. */
    Set<String> HUMAN_ROLES = Set.of(Roles.ADMIN, Roles.TEACHER, Roles.STUDENT);

    /**
     * Idempotent create of the accounts with the ids the caller chose: an id that already exists is left unchanged and
     * reported as {@link Outcome#EXISTING} with its stored roles and state, so a retry after a timeout or a second run
     * never creates a second account. Each item has its own outcome; one refusal never undoes the others. The
     * accounts are enabled and have no password (students sign in with Google, DEC-07).
     *
     * @return one result per request, in the order of {@code batch}
     */
    List<Provisioned> ensureAccounts(List<AccountRequest> batch);

    /**
     * Disables the account and ends its sign-in sessions ({@code auth} revoke). Idempotent; an account that does not
     * exist is not an error.
     *
     * @throws org.springframework.web.ErrorResponseException 409 {@code LAST_ADMIN} when it is the last usable admin
     */
    void disable(UUID accountId);

    /** Enables the account again, also after a {@link #disable}. Idempotent; an unknown account is not an error. */
    void enable(UUID accountId);

    /** The state of each account; ids {@code auth} does not know are {@link AccountState#NONE}. */
    Map<UUID, AccountState> states(Collection<UUID> accountIds);

    /**
     * The accounts that already use these e-mails (case-insensitive), keyed by the lower-case e-mail; e-mails without
     * an account are absent. Used to refuse a staff e-mail before creating (DEC-15) and to adopt an existing account.
     */
    Map<String, ExistingAccount> findByEmails(Collection<String> emails);

    /** What an account means for the person: none, granted but never used, used, switched off. */
    enum AccountState {
        /** No account (or {@code auth} no longer has it). */
        NONE,
        /** The account exists and may sign in, but nobody has signed in with it yet. */
        GRANTED,
        /** The account has been used to sign in. */
        SIGNED_IN,
        /** The account cannot sign in. */
        DISABLED
    }

    /** {@code CREATED}, {@code EXISTING} (the id was there; nothing changed) or {@code REFUSED} by {@code auth}. */
    enum Outcome { CREATED, EXISTING, REFUSED }

    /**
     * One account to create.
     *
     * @param role {@link Roles#ADMIN}, {@link Roles#TEACHER} or {@link Roles#STUDENT}
     */
    record AccountRequest(UUID accountId, String email, String displayName, String role) {

        public AccountRequest {
            Objects.requireNonNull(accountId, "accountId");
            Objects.requireNonNull(email, "email");
            Objects.requireNonNull(displayName, "displayName");
            if (!HUMAN_ROLES.contains(role)) {
                throw new IllegalArgumentException("unknown role " + role);
            }
        }

        @Override
        public String toString() {
            // e-mail та ім'я — персональні дані: у журнали потрапляє лише id
            return "AccountRequest[accountId=" + accountId + ", role=" + role + "]";
        }
    }

    /**
     * The outcome of one {@link AccountRequest}.
     *
     * @param roles   the stored roles (empty when refused)
     * @param refusal the stable code of {@code auth} when refused ({@code email-taken}, {@code validation}, …), or
     *                {@code ROLE_MISMATCH} when the id exists without the requested role; {@code null} otherwise
     */
    record Provisioned(UUID accountId, Outcome outcome, AccountState state, Set<String> roles, String refusal) {

        public static final String ROLE_MISMATCH = "ROLE_MISMATCH";

        public Provisioned {
            roles = roles == null ? Set.of() : Set.copyOf(roles);
        }

        public boolean succeeded() {
            return outcome != Outcome.REFUSED;
        }
    }

    /** An account that already uses an e-mail: enough to refuse a staff account or adopt a student's. */
    record ExistingAccount(UUID id, Set<String> roles, AccountState state) {

        public ExistingAccount {
            roles = Set.copyOf(roles);
        }

        /** An admin or a teacher: such an account is never a student's (DEC-15). */
        public boolean isStaff() {
            return roles.contains(Roles.ADMIN) || roles.contains(Roles.TEACHER);
        }

        public boolean hasRole(String role) {
            return roles.contains(role);
        }
    }
}
