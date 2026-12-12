package ua.vtc.rozklad.core.classroom.internal.gateway;

import java.time.Clock;
import java.time.Instant;
import java.time.format.DateTimeParseException;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.MediaType;
import org.springframework.security.oauth2.core.OAuth2AuthorizationException;
import org.springframework.web.client.ResourceAccessException;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientException;
import org.springframework.web.client.RestClientResponseException;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import ua.vtc.rozklad.core.classroom.internal.gateway.ClassroomGatewayException.Reason;

/**
 * The teacher's own Classroom access token from auth (lane 3-8c): {@code POST /auth/internal/google/classroom-token}
 * with core's {@code SERVICE_CORE} token and {@code {"accountId": …}}, answer {@code {"accessToken", "expiresAt"}}
 * (ISO instant). auth keeps the refresh token and never returns it. 409 means the teacher has not connected Google
 * Classroom (or must connect again); 404 that auth has no such endpoint; 503 {@code classroom-grant-unavailable} that
 * auth has the grants switched off. Cached per account until a minute before the end; the token is
 * never logged.
 */
public class AuthClassroomTokens {

    static final String PATH = "/google/classroom-token";

    private static final Logger log = LoggerFactory.getLogger(AuthClassroomTokens.class);

    private final RestClient auth;
    private final JsonMapper json;
    private final Clock clock;
    private final Map<UUID, AccessToken> cache = new ConcurrentHashMap<>();

    /** @param auth a client of auth's internal API ({@code …/auth/internal}) with core's service token */
    public AuthClassroomTokens(RestClient auth, JsonMapper json, Clock clock) {
        this.auth = Objects.requireNonNull(auth, "auth");
        this.json = Objects.requireNonNull(json, "json");
        this.clock = Objects.requireNonNull(clock, "clock");
    }

    public String tokenFor(UUID accountId) {
        Objects.requireNonNull(accountId, "accountId");
        Instant now = clock.instant();
        AccessToken cached = cache.get(accountId);
        if (cached != null && cached.usableAt(now)) {
            return cached.value();
        }
        AccessToken fresh = fetch(accountId);
        cache.put(accountId, fresh);
        return fresh.value();
    }

    /** Forgets the account's token (Google refused it: the teacher may have disconnected). */
    public void forget(UUID accountId) {
        cache.remove(accountId);
    }

    /** auth's 503 {@code classroom-grant-unavailable}: no token key on a production issuer (3-8c). */
    private boolean grantsOff(RestClientResponseException e) {
        try {
            return "classroom-grant-unavailable".equals(json.readTree(e.getResponseBodyAsString()).path("code")
                    .asString(""));
        } catch (JacksonException ignored) {
            return false;
        }
    }

    private AccessToken fetch(UUID accountId) {
        String body;
        try {
            body = auth.post().uri(PATH)
                    .contentType(MediaType.APPLICATION_JSON)
                    .body(json.writeValueAsString(Map.of("accountId", accountId.toString())))
                    .retrieve()
                    .body(String.class);
        } catch (RestClientResponseException e) {
            int status = e.getStatusCode().value();
            log.warn("auth answered {} for a Classroom token", status);
            throw switch (status) {
                // classroom-not-connected and classroom-reconnect (a grant Google revoked): the teacher connects again
                case 409 -> new ClassroomGatewayException(Reason.GRANT_REQUIRED, status, "no Classroom grant");
                case 404 -> new ClassroomGatewayException(Reason.NOT_CONFIGURED, status,
                        "auth has no Classroom token endpoint");
                case 503 -> grantsOff(e) ? new ClassroomGatewayException(Reason.NOT_CONFIGURED, status,
                        "auth has Classroom grants switched off")
                        : new ClassroomGatewayException(Reason.UNAVAILABLE, status, "Google is down for auth");
                default -> new ClassroomGatewayException(Reason.UNAVAILABLE, status,
                        "auth answered " + status + " for a Classroom token");
            };
        } catch (ResourceAccessException | OAuth2AuthorizationException e) {
            log.warn("auth is unreachable for a Classroom token: {}", e.getClass().getSimpleName());
            throw new ClassroomGatewayException(Reason.UNAVAILABLE, 0, "auth unreachable", e);
        } catch (RestClientException e) {
            log.warn("The Classroom token call to auth failed: {}", e.getClass().getSimpleName());
            throw new ClassroomGatewayException(Reason.UNAVAILABLE, 0, "auth call failed", e);
        }
        try {
            JsonNode answer = json.readTree(body == null ? "" : body);
            String token = answer.path("accessToken").asString(null);
            String expiresAt = answer.path("expiresAt").asString(null);
            if (token == null || token.isBlank() || expiresAt == null) {
                throw new ClassroomGatewayException(Reason.UNAVAILABLE, 200, "auth answered no Classroom token");
            }
            return new AccessToken(token, Instant.parse(expiresAt));
        } catch (JacksonException | DateTimeParseException e) {
            throw new ClassroomGatewayException(Reason.UNAVAILABLE, 200, "auth answered an unreadable token", e);
        }
    }
}
