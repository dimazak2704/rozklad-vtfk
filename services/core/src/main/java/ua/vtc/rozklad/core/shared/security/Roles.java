package ua.vtc.rozklad.core.shared.security;

import java.util.Set;

/** Roles of the access token ({@link TokenRoles}); Spring authorities are {@code ROLE_<name>}. */
public final class Roles {

    /** The administrator: may do everything, including the system area (settings, Telegram, access). */
    public static final String ADMIN = "ADMIN";
    /**
     * The dispatcher office: all of the office's daily and planning work like {@link #ADMIN}, but the
     * system area (settings, Telegram and e-mail admin, access management) is read-only.
     */
    public static final String DISPATCHER = "DISPATCHER";
    public static final String TEACHER = "TEACHER";
    /** The office: {@link #ADMIN} or {@link #DISPATCHER}. */
    public static final Set<String> OFFICE = Set.of(ADMIN, DISPATCHER);
    /**
     * Any service account (client credentials). Not enough for core's internal and import API: each
     * service also carries its own role below and core checks that one (least privilege).
     */
    public static final String SERVICE = "SERVICE";
    /** The Telegram bot (notification): teacher replies, absences, teacher lookup. */
    public static final String SERVICE_NOTIFICATION = "SERVICE_NOTIFICATION";
    /** The importer: catalog snapshot and {@code /api/admin/import/**}. */
    public static final String SERVICE_IMPORTER = "SERVICE_IMPORTER";

    private Roles() {
    }
}
