package ua.vtc.rozklad.core.shared.security;

/** Roles of the access token ({@link TokenRoles}); Spring authorities are {@code ROLE_<name>}. */
public final class Roles {

    /** Dispatcher / deputy director. */
    public static final String ADMIN = "ADMIN";
    public static final String TEACHER = "TEACHER";
    /**
     * A student of the college (diploma, signs in with Google). Reaches only {@code /api/me} (exact), its own
     * {@code /api/student/**}, {@code /api/capabilities} and the SSE stream ({@link SecurityConfig}).
     */
    public static final String STUDENT = "STUDENT";
    /**
     * Any service account (client credentials). Not enough for core's internal and import API: each
     * service also carries its own role below and core checks that one (least privilege).
     */
    public static final String SERVICE = "SERVICE";
    /** The Telegram bot (notification): teacher replies, absences, teacher lookup. */
    public static final String SERVICE_NOTIFICATION = "SERVICE_NOTIFICATION";
    /** The importer: catalog snapshot and {@code /api/admin/import/**}. */
    public static final String SERVICE_IMPORTER = "SERVICE_IMPORTER";
    /**
     * Core itself (client {@code rozklad-core}) when it calls notification or the importer. Core never accepts it
     * on its own API: no rule here names it, so a leaked core token opens nothing in core.
     */
    public static final String SERVICE_CORE = "SERVICE_CORE";

    private Roles() {
    }
}
