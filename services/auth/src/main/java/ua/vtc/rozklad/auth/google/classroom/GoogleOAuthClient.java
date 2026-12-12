package ua.vtc.rozklad.auth.google.classroom;

import java.io.IOException;
import java.io.InputStream;
import java.net.URI;
import java.net.http.HttpClient;
import java.time.Duration;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.util.LinkedMultiValueMap;
import org.springframework.util.MultiValueMap;
import org.springframework.web.client.ResourceAccessException;
import org.springframework.web.client.RestClient;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * The three calls to Google's OAuth endpoints this feature makes, over plain REST (DEC-30: no Google client library):
 * the authorization-code exchange with PKCE, the refresh-token grant and the revocation. The client authenticates
 * with {@code client_secret_basic}, like the sign-in registration. Tokens are request or response bodies only: never
 * part of a URL, an exception message or a log line.
 * <p>
 * Failures: Google's {@code invalid_grant} becomes {@link GoogleCallException.Kind#INVALID_GRANT} (revoked or expired
 * refresh token, reused code), any other 4xx {@link GoogleCallException.Kind#REJECTED}, 429/5xx, a timeout or a
 * network error {@link GoogleCallException.Kind#UNAVAILABLE}.
 */
class GoogleOAuthClient {

    private static final JsonMapper JSON = JsonMapper.builder().build();

    private final RestClient http;
    private final String clientId;
    private final String clientSecret;
    private final URI tokenUri;
    private final URI revocationUri;
    private final boolean authenticateRevocation;

    /**
     * @param authenticateRevocation send the client credentials and an RFC 7009 {@code token_type_hint} with a
     *                               revocation: the development mock requires them; Google documents only
     *                               {@code token}, so production sends exactly that
     */
    GoogleOAuthClient(String clientId, String clientSecret, URI tokenUri, URI revocationUri, Duration timeout,
            boolean authenticateRevocation) {
        this.authenticateRevocation = authenticateRevocation;
        this.clientId = clientId;
        this.clientSecret = clientSecret == null ? "" : clientSecret;
        this.tokenUri = tokenUri;
        this.revocationUri = revocationUri;
        var factory = new JdkClientHttpRequestFactory(HttpClient.newBuilder()
                .connectTimeout(timeout)
                .followRedirects(HttpClient.Redirect.NEVER)
                .build());
        factory.setReadTimeout(timeout);
        this.http = RestClient.builder().requestFactory(factory).build();
    }

    /** Exchanges an authorization code (with its PKCE verifier) for tokens. */
    TokenResponse exchangeCode(String code, String codeVerifier, String redirectUri) {
        MultiValueMap<String, String> form = new LinkedMultiValueMap<>();
        form.add("grant_type", "authorization_code");
        form.add("code", code);
        form.add("code_verifier", codeVerifier);
        form.add("redirect_uri", redirectUri);
        return token(form);
    }

    /** A fresh access token for a stored refresh token. */
    TokenResponse refresh(String refreshToken) {
        MultiValueMap<String, String> form = new LinkedMultiValueMap<>();
        form.add("grant_type", "refresh_token");
        form.add("refresh_token", refreshToken);
        return token(form);
    }

    /**
     * Revokes a token at Google (a refresh token revokes the whole grant). An already invalid token counts as revoked;
     * only an unavailable Google throws.
     */
    void revoke(String token, boolean refreshToken) {
        MultiValueMap<String, String> form = new LinkedMultiValueMap<>();
        form.add("token", token);
        if (authenticateRevocation) {
            form.add("token_type_hint", refreshToken ? "refresh_token" : "access_token");
        }
        Response response = post(revocationUri, form, authenticateRevocation);
        if (response.status() >= 500 || response.status() == 429) {
            throw new GoogleCallException(GoogleCallException.Kind.UNAVAILABLE, "revocation answered " + response.status());
        }
    }

    private TokenResponse token(MultiValueMap<String, String> form) {
        Response response = post(tokenUri, form, true);
        if (response.status() == 200) {
            JsonNode body = response.body();
            String accessToken = text(body, "access_token");
            if (accessToken == null) {
                throw new GoogleCallException(GoogleCallException.Kind.REJECTED, "token response without access_token");
            }
            long expiresIn = body.path("expires_in").asLong(0);
            return new TokenResponse(accessToken, text(body, "refresh_token"), expiresIn, text(body, "scope"),
                    text(body, "id_token"));
        }
        if (response.status() == 429 || response.status() >= 500) {
            throw new GoogleCallException(GoogleCallException.Kind.UNAVAILABLE, "token endpoint answered "
                    + response.status());
        }
        String error = text(response.body(), "error");
        if ("invalid_grant".equals(error)) {
            throw new GoogleCallException(GoogleCallException.Kind.INVALID_GRANT, "token endpoint: invalid_grant");
        }
        // лише код помилки OAuth зі списку RFC 6749 (без опису: там може бути що завгодно)
        throw new GoogleCallException(GoogleCallException.Kind.REJECTED, "token endpoint answered "
                + response.status() + (error != null && error.matches("[a-z_]{1,40}") ? " " + error : ""));
    }

    private Response post(URI uri, MultiValueMap<String, String> form, boolean authenticate) {
        try {
            return http.post().uri(uri)
                    .contentType(MediaType.APPLICATION_FORM_URLENCODED)
                    .accept(MediaType.APPLICATION_JSON)
                    .headers(headers -> {
                        if (authenticate) {
                            headers.setBasicAuth(HttpHeaders.encodeBasicAuth(clientId, clientSecret, null));
                        }
                    })
                    .body(form)
                    .exchange((request, response) -> new Response(response.getStatusCode().value(),
                            parse(response.getBody())));
        } catch (ResourceAccessException unreachable) {
            throw new GoogleCallException(GoogleCallException.Kind.UNAVAILABLE, "Google is unreachable");
        }
    }

    private static JsonNode parse(InputStream body) throws IOException {
        byte[] bytes = body.readNBytes(64 * 1024);
        if (bytes.length == 0) {
            return JSON.createObjectNode();
        }
        try {
            return JSON.readTree(bytes);
        } catch (JacksonException notJson) {
            return JSON.createObjectNode();
        }
    }

    private static String text(JsonNode node, String field) {
        JsonNode value = node.get(field);
        return value == null || !value.isString() || value.asString().isEmpty() ? null : value.asString();
    }

    private record Response(int status, JsonNode body) {
    }

    /**
     * Google's token response.
     *
     * @param refreshToken present after a consent with {@code access_type=offline}
     * @param scope        the scopes actually granted, space-separated (granular consent may grant fewer)
     * @param idToken      present when {@code openid} was requested
     */
    record TokenResponse(String accessToken, String refreshToken, long expiresInSeconds, String scope,
            String idToken) {

        @Override
        public String toString() {
            // токени не потрапляють у логи навіть через toString
            return "TokenResponse[expiresIn=" + expiresInSeconds + ", scope=" + scope + "]";
        }
    }
}
