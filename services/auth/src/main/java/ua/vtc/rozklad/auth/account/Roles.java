package ua.vtc.rozklad.auth.account;

import java.util.Set;

/** Human roles stored in {@code account_role}; service roles live in client configuration. */
public final class Roles {

    /** The administrator: may do everything. Only this role counts for the last-admin rule. */
    public static final String ADMIN = "ADMIN";
    /** The dispatcher office: the office's work, read-only system area (enforced by core). */
    public static final String DISPATCHER = "DISPATCHER";
    public static final String TEACHER = "TEACHER";
    public static final Set<String> HUMAN = Set.of(ADMIN, DISPATCHER, TEACHER);

    private Roles() {
    }
}
