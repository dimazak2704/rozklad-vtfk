package ua.vtc.rozklad.core.classroom.internal.gateway;

import java.net.URI;
import java.time.Clock;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.concurrent.ConcurrentHashMap;
import java.util.function.Supplier;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.MediaType;
import org.springframework.util.LinkedMultiValueMap;
import org.springframework.util.MultiValueMap;
import org.springframework.web.client.ResourceAccessException;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientException;
import org.springframework.web.client.RestClientResponseException;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import ua.vtc.rozklad.core.classroom.internal.gateway.ClassroomGatewayException.Reason;

/**
 * Access tokens of the service account acting as a Workspace user (domain-wide delegation): {@code POST} of
 * {@code grant_type=urn:ietf:params:oauth:grant-type:jwt-bearer&assertion=<JWT>} (form-encoded) to Google's token
 * endpoint, answer {@code access_token} and {@code expires_in}. Tokens are cached per user until a minute before
 * they end. {@code unauthorized_client}/{@code access_denied} mean the delegation or a scope is not allowed in the
 * Admin console; {@code invalid_grant} a wrong key or an unknown user. Neither the assertion nor the token is
 * logged.
 */
public class ServiceAccountTokens {

    static final String GRANT_TYPE = "urn:ietf:params:oauth:grant-type:jwt-bearer";

    private static final Logger log = LoggerFactory.getLogger(ServiceAccountTokens.class);

    private final RestClient tokenEndpoint;
    private final String audience;
    private final Supplier<ServiceAccountKey> key;
    private final JsonMapper json;
    private final Clock clock;
    private final Map<String, AccessToken> cache = new ConcurrentHashMap<>();

    /**
     * @param tokenEndpoint a client of Google's token host
     * @param audience      the absolute token endpoint URL: the POST goes there and it is the JWT {@code aud}
     * @param key           the service account key, loaded on the first call
     */
    public ServiceAccountTokens(RestClient tokenEndpoint, String audience, Supplier<ServiceAccountKey> key,
                                JsonMapper json, Clock clock) {
        this.tokenEndpoint = Objects.requireNonNull(tokenEndpoint, "tokenEndpoint");
        this.audience = Objects.requireNonNull(audience, "audience");
        this.key = Objects.requireNonNull(key, "key");
        this.json = Objects.requireNonNull(json, "json");
        this.clock = Objects.requireNonNull(clock, "clock");
    }

    /** A token that acts as {@code subject} with the Classroom scopes. */
    public String tokenFor(String subject) {
        Objects.requireNonNull(subject, "subject");
        Instant now = clock.instant();
        AccessToken cached = cache.get(subject);
        if (cached != null && cached.usableAt(now)) {
            return cached.value();
        }
        AccessToken fresh = fetch(subject, now);
        cache.put(subject, fresh);
        return fresh.value();
    }

    private AccessToken fetch(String subject, Instant now) {
        String assertion = key.get().assertion(subject, GoogleClassroomRest.SCOPES, audience, now, json);
        MultiValueMap<String, String> form = new LinkedMultiValueMap<>();
        form.add("grant_type", GRANT_TYPE);
        form.add("assertion", assertion);
        String body;
        try {
            body = tokenEndpoint.post().uri(URI.create(audience))
                    .contentType(MediaType.APPLICATION_FORM_URLENCODED)
                    .body(form)
                    .retrieve()
                    .body(String.class);
        } catch (RestClientResponseException e) {
            throw failure(e.getStatusCode().value(), e.getResponseBodyAsString());
        } catch (ResourceAccessException e) {
            log.warn("Google's token endpoint is unreachable: {}", e.getClass().getSimpleName());
            throw new ClassroomGatewayException(Reason.UNAVAILABLE, 0, "token endpoint unreachable", e);
        } catch (RestClientException e) {
            log.warn("Google's token endpoint call failed: {}", e.getClass().getSimpleName());
            throw new ClassroomGatewayException(Reason.UNAVAILABLE, 0, "token endpoint failed", e);
        }
        try {
            JsonNode answer = json.readTree(body == null ? "" : body);
            String token = answer.path("access_token").asString(null);
            long seconds = answer.path("expires_in").asLong(0);
            if (token == null || token.isBlank() || seconds <= 0) {
                throw new ClassroomGatewayException(Reason.UNAVAILABLE, 200, "the token answer has no token");
            }
            return new AccessToken(token, now.plusSeconds(seconds));
        } catch (JacksonException e) {
            throw new ClassroomGatewayException(Reason.UNAVAILABLE, 200, "the token answer is not JSON", e);
        }
    }

    private ClassroomGatewayException failure(int status, String body) {
        String error = null;
        try {
            error = json.readTree(body == null ? "" : body).path("error").asString(null);
        } catch (JacksonException notJson) {
            // не JSON: лишається HTTP-статус
        }
        log.warn("Google's token endpoint answered {} {}", status, error);
        if (status >= 500 || status == 429) {
            return new ClassroomGatewayException(status == 429 ? Reason.RATE_LIMITED : Reason.UNAVAILABLE, status,
                    "token endpoint answered " + status);
        }
        if ("invalid_client".equals(error) || "invalid_scope".equals(error)) {
            return new ClassroomGatewayException(Reason.NOT_CONFIGURED, status, "token endpoint: " + error);
        }
        return new ClassroomGatewayException(Reason.UNAUTHORIZED, status,
                "token endpoint: " + (error == null ? String.valueOf(status) : error));
    }

    /** The scopes asked for (for the admin's checklist of the Admin console). */
    public static List<String> scopes() {
        return GoogleClassroomRest.SCOPES;
    }
}
