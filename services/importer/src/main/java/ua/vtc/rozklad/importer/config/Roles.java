package ua.vtc.rozklad.importer.config;

/** Roles of the access token ({@link TokenRoles}); Spring authorities are {@code ROLE_<name>}. */
public final class Roles {

    /** Dispatcher / deputy director. */
    public static final String ADMIN = "ADMIN";
    /** Any service account (client credentials): the bot parses absence messages. */
    public static final String SERVICE = "SERVICE";
    /**
     * Core (client {@code rozklad-core}): the only caller of the AI assist API {@code /api/import/ai/assist/**},
     * which receives payloads masked by core and is hidden from the outside by the gateway.
     */
    public static final String SERVICE_CORE = "SERVICE_CORE";

    private Roles() {
    }
}
