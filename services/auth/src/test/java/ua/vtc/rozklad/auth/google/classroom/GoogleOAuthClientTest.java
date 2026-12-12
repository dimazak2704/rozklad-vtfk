package ua.vtc.rozklad.auth.google.classroom;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Base64;
import java.util.List;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

/** The three calls to Google against a loopback stub: request shape, the mapping of failures, no token in messages. */
class GoogleOAuthClientTest {

    private static final String REFRESH = "1//synthetic-refresh-token";

    private HttpServer server;
    private final List<Recorded> requests = new ArrayList<>();
    private final AtomicReference<Reply> reply = new AtomicReference<>(new Reply(200, "{}", 0));

    @BeforeEach
    void start() throws IOException {
        server = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0);
        server.createContext("/", exchange -> {
            String body = new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8);
            requests.add(new Recorded(exchange.getRequestURI().getPath(), body,
                    exchange.getRequestHeaders().getFirst("Authorization"),
                    exchange.getRequestHeaders().getFirst("Content-Type")));
            Reply next = reply.get();
            if (next.delayMillis() > 0) {
                try {
                    Thread.sleep(next.delayMillis());
                } catch (InterruptedException interrupted) {
                    Thread.currentThread().interrupt();
                }
            }
            byte[] bytes = next.body().getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().add("Content-Type", "application/json");
            exchange.sendResponseHeaders(next.status(), bytes.length == 0 ? -1 : bytes.length);
            if (bytes.length > 0) {
                exchange.getResponseBody().write(bytes);
            }
            exchange.close();
        });
        server.start();
    }

    @AfterEach
    void stop() {
        server.stop(0);
    }

    @Test
    void theCodeExchangeSendsPkceAndTheClientCredentialsAsBasic() {
        reply.set(new Reply(200, """
                {"access_token":"ya29.a","expires_in":3599,"refresh_token":"1//r","scope":"openid email",
                 "token_type":"Bearer","id_token":"x.y.z"}""", 0));

        GoogleOAuthClient.TokenResponse tokens = client(false).exchangeCode("code-1", "verifier-1",
                "http://localhost:8088/auth/google/classroom/callback");

        assertThat(tokens.accessToken()).isEqualTo("ya29.a");
        assertThat(tokens.refreshToken()).isEqualTo("1//r");
        assertThat(tokens.expiresInSeconds()).isEqualTo(3599);
        assertThat(tokens.scope()).isEqualTo("openid email");
        assertThat(tokens.idToken()).isEqualTo("x.y.z");
        assertThat(tokens.toString()).doesNotContain("ya29.a").doesNotContain("1//r");
        Recorded request = requests.getFirst();
        assertThat(request.path()).isEqualTo("/token");
        assertThat(request.contentType()).startsWith("application/x-www-form-urlencoded");
        assertThat(request.body()).contains("grant_type=authorization_code").contains("code=code-1")
                .contains("code_verifier=verifier-1")
                .contains("redirect_uri=http%3A%2F%2Flocalhost%3A8088%2Fauth%2Fgoogle%2Fclassroom%2Fcallback");
        assertThat(request.authorization()).isEqualTo("Basic "
                + Base64.getEncoder().encodeToString("client-id:client-secret".getBytes(StandardCharsets.UTF_8)));
    }

    @Test
    void aRefreshSendsTheRefreshGrant() {
        reply.set(new Reply(200, "{\"access_token\":\"ya29.b\",\"expires_in\":3600}", 0));

        GoogleOAuthClient.TokenResponse tokens = client(false).refresh(REFRESH);

        assertThat(tokens.accessToken()).isEqualTo("ya29.b");
        assertThat(tokens.refreshToken()).isNull();
        assertThat(tokens.scope()).isNull();
        assertThat(requests.getFirst().body()).contains("grant_type=refresh_token")
                .contains("refresh_token=1%2F%2Fsynthetic-refresh-token");
    }

    @Test
    void invalidGrantIsItsOwnKindAndNeverEchoesTheToken() {
        reply.set(new Reply(400, "{\"error\":\"invalid_grant\",\"error_description\":\"Token has been expired or revoked.\"}", 0));

        assertThatThrownBy(() -> client(false).refresh(REFRESH))
                .isInstanceOfSatisfying(GoogleCallException.class, failed -> {
                    assertThat(failed.kind()).isEqualTo(GoogleCallException.Kind.INVALID_GRANT);
                    assertThat(failed.getMessage()).doesNotContain(REFRESH).doesNotContain("expired");
                });
    }

    @Test
    void anotherClientErrorIsRejectedWithOnlyTheOAuthErrorCode() {
        reply.set(new Reply(401, "{\"error\":\"invalid_client\",\"error_description\":\"secret <b>wrong</b>\"}", 0));

        assertThatThrownBy(() -> client(false).refresh(REFRESH))
                .isInstanceOfSatisfying(GoogleCallException.class, failed -> {
                    assertThat(failed.kind()).isEqualTo(GoogleCallException.Kind.REJECTED);
                    assertThat(failed.getMessage()).contains("invalid_client").doesNotContain("wrong");
                });
    }

    @Test
    void aSuccessWithoutAnAccessTokenIsRejected() {
        reply.set(new Reply(200, "not json", 0));

        assertThatThrownBy(() -> client(false).refresh(REFRESH))
                .isInstanceOfSatisfying(GoogleCallException.class,
                        failed -> assertThat(failed.kind()).isEqualTo(GoogleCallException.Kind.REJECTED));
    }

    @Test
    void serverErrorsThrottlingAndTimeoutsAreUnavailable() {
        reply.set(new Reply(503, "", 0));
        assertKind(GoogleCallException.Kind.UNAVAILABLE);
        reply.set(new Reply(429, "{\"error\":\"rate_limit\"}", 0));
        assertKind(GoogleCallException.Kind.UNAVAILABLE);
        reply.set(new Reply(200, "{\"access_token\":\"late\"}", 1500));
        assertKind(GoogleCallException.Kind.UNAVAILABLE);
    }

    @Test
    void googleUnreachableIsUnavailable() {
        server.stop(0);

        assertKind(GoogleCallException.Kind.UNAVAILABLE);
    }

    @Test
    void theRevocationSendsOnlyTheTokenToGoogleAndToleratesAnAlreadyInvalidOne() {
        reply.set(new Reply(400, "{\"error\":\"invalid_token\"}", 0));

        client(false).revoke(REFRESH, true);

        Recorded request = requests.getFirst();
        assertThat(request.path()).isEqualTo("/revoke");
        assertThat(request.body()).isEqualTo("token=1%2F%2Fsynthetic-refresh-token");
        assertThat(request.authorization()).isNull();
    }

    @Test
    void theMockRevocationAlsoCarriesTheClientAndAHint() {
        reply.set(new Reply(200, "", 0));

        client(true).revoke(REFRESH, true);

        assertThat(requests.getFirst().body()).contains("token_type_hint=refresh_token");
        assertThat(requests.getFirst().authorization()).startsWith("Basic ");
    }

    @Test
    void aRevocationWhileGoogleIsDownThrows() {
        reply.set(new Reply(500, "", 0));

        assertThatThrownBy(() -> client(false).revoke(REFRESH, true))
                .isInstanceOfSatisfying(GoogleCallException.class, failed -> {
                    assertThat(failed.kind()).isEqualTo(GoogleCallException.Kind.UNAVAILABLE);
                    assertThat(failed.getMessage()).doesNotContain(REFRESH);
                });
    }

    private void assertKind(GoogleCallException.Kind kind) {
        assertThatThrownBy(() -> client(false).refresh(REFRESH))
                .isInstanceOfSatisfying(GoogleCallException.class, failed -> assertThat(failed.kind()).isEqualTo(kind));
    }

    private GoogleOAuthClient client(boolean mock) {
        String base = "http://127.0.0.1:" + server.getAddress().getPort();
        return new GoogleOAuthClient("client-id", "client-secret", URI.create(base + "/token"),
                URI.create(base + "/revoke"), Duration.ofMillis(700), mock);
    }

    private record Recorded(String path, String body, String authorization, String contentType) {
    }

    private record Reply(int status, String body, long delayMillis) {
    }
}
