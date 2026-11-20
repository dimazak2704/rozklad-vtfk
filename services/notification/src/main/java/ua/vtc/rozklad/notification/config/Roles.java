package ua.vtc.rozklad.notification.config;

/** Roles of the access token ({@link TokenRoles}); Spring authorities are {@code ROLE_<name>}. */
public final class Roles {

    /** Dispatcher / deputy director. */
    public static final String ADMIN = "ADMIN";
    public static final String TEACHER = "TEACHER";
    /** A student (diploma): own Telegram binding, notification preferences and inbox only. */
    public static final String STUDENT = "STUDENT";
    /** Any service account (client credentials). */
    public static final String SERVICE = "SERVICE";
    /**
     * Core (client {@code rozklad-core}): the only caller of {@code /api/internal/**} here (PDF conversion,
     * binding counts).
     */
    public static final String SERVICE_CORE = "SERVICE_CORE";

    private Roles() {
    }
}
