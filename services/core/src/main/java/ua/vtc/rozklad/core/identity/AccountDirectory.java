package ua.vtc.rozklad.core.identity;

import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import ua.vtc.rozklad.core.shared.security.Roles;

/**
 * Read-only lookup of sign-in accounts in {@code auth} for other modules (for example the contingent, which links a
 * student to an existing account and must refuse staff accounts, DEC-15). Holds no personal data beyond the roles
 * and the enabled flag.
 */
public interface AccountDirectory {

    /**
     * The account, or empty when {@code auth} has none with this id.
     *
     * @throws org.springframework.web.ErrorResponseException 503 when {@code auth} cannot be asked
     */
    Optional<AccountSummary> find(UUID accountId);

    /** What other modules may know about an account: its roles and whether it may sign in. */
    record AccountSummary(UUID id, Set<String> roles, boolean enabled) {

        public AccountSummary {
            roles = Set.copyOf(roles);
        }

        /** An admin or a teacher: such an account is never a student's (DEC-15). */
        public boolean isStaff() {
            return roles.contains(Roles.ADMIN) || roles.contains(Roles.TEACHER);
        }

        public boolean isStudent() {
            return roles.contains(Roles.STUDENT);
        }
    }
}
