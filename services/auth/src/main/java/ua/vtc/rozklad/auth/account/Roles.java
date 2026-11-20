package ua.vtc.rozklad.auth.account;

import java.util.Collection;
import java.util.Set;

/**
 * People's roles stored in {@code account_role}; service roles live in client configuration.
 * <ul>
 *   <li>{@link #STAFF} (ADMIN, TEACHER) decides password self-service, invites and password links;</li>
 *   <li>{@link #STUDENT} signs in with Google only (the demo seed of the local stand gives passwords directly)
 *       and never shares an account with a staff role (DEC-15).</li>
 * </ul>
 */
public final class Roles {

    public static final String ADMIN = "ADMIN";
    public static final String TEACHER = "TEACHER";
    public static final String STUDENT = "STUDENT";
    /** College staff: the roles that may hold a password of their own. */
    public static final Set<String> STAFF = Set.of(ADMIN, TEACHER);
    /** Every role an account may hold. */
    public static final Set<String> ALL = Set.of(ADMIN, TEACHER, STUDENT);

    private Roles() {
    }

    /** {@code false} when the roles mix {@link #STUDENT} with a staff role (DEC-15). */
    public static boolean combinable(Collection<String> roles) {
        return !roles.contains(STUDENT) || roles.stream().noneMatch(STAFF::contains);
    }

    /** At least one staff role. */
    public static boolean anyStaff(Collection<?> roles) {
        return roles.stream().anyMatch(STAFF::contains);
    }
}
