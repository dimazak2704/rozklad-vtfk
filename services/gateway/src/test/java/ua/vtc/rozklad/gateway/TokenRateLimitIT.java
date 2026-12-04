package ua.vtc.rozklad.gateway;

import static org.assertj.core.api.Assertions.assertThat;

import com.nimbusds.jose.JOSEException;
import com.nimbusds.jose.jwk.JWKSet;
import com.nimbusds.jose.jwk.RSAKey;
import com.nimbusds.jose.jwk.gen.RSAKeyGenerator;
import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webtestclient.autoconfigure.AutoConfigureWebTestClient;
import org.springframework.context.annotation.Import;
import org.springframework.http.HttpHeaders;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.reactive.server.WebTestClient;

/**
 * A signed-in teacher has a bucket of their own: an anonymous flood from the same address (the college NAT)
 * does not answer them 429, and a forged token does not buy the flood a fresh bucket.
 */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
        properties = {"API_RATE_LIMIT_PER_SECOND=1", "API_RATE_LIMIT_BURST=3",
                "AUTH_ISSUER=" + TokenRateLimitIT.ISSUER, "AUTH_AUDIENCE=rozklad-api"})
@AutoConfigureWebTestClient
@Import(RedisTestcontainersConfiguration.class)
class TokenRateLimitIT {

    static final String ISSUER = "https://rozklad.test/auth";

    private static final FakeService CORE = new FakeService("core");
    private static final RSAKey KEY = generate("k1");
    private static final RSAKey FOREIGN_KEY = generate("k1");
    private static final HttpServer AUTH = jwks(new JWKSet(KEY.toPublicJWK()).toString());

    @Autowired
    private WebTestClient client;

    @DynamicPropertySource
    static void services(DynamicPropertyRegistry registry) {
        registry.add("CORE_URL", CORE::baseUrl);
        registry.add("AUTH_JWKS_URI", () -> "http://127.0.0.1:" + AUTH.getAddress().getPort() + "/jwks");
    }

    @AfterAll
    static void stop() {
        CORE.close();
        AUTH.stop(0);
    }

    @Test
    void anAnonymousFloodDoesNotLockOutASignedInTeacher() throws JOSEException {
        assertThat(burst(null)).as("anonymous, one address").contains(429);

        String teacher = ClientKeyResolverTest.token(KEY, "k1", ISSUER, "rozklad-api",
                Instant.now().plusSeconds(300), "teacher-1");
        assertThat(burst(teacher)).as("the teacher from the same address").startsWith(200, 200, 200);

        // a token auth did not sign is no token: it shares the flooded address bucket (a fresh one answers 200 x3)
        String forged = ClientKeyResolverTest.token(FOREIGN_KEY, "k1", ISSUER, "rozklad-api",
                Instant.now().plusSeconds(300), "teacher-2");
        assertThat(burst(forged)).as("a forged token").contains(429);
    }

    private List<Integer> burst(String token) {
        List<Integer> statuses = new ArrayList<>();
        for (int i = 0; i < 8; i++) {
            WebTestClient.RequestHeadersSpec<?> request = client.get().uri("/api/admin/teachers");
            if (token != null) {
                request = request.header(HttpHeaders.AUTHORIZATION, "Bearer " + token);
            }
            statuses.add(request.exchange().returnResult(String.class).getStatus().value());
        }
        return statuses;
    }

    private static RSAKey generate(String kid) {
        try {
            return new RSAKeyGenerator(2048).keyID(kid).generate();
        } catch (JOSEException e) {
            throw new IllegalStateException(e);
        }
    }

    private static HttpServer jwks(String json) {
        try {
            HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
            server.createContext("/jwks", exchange -> {
                try (exchange) {
                    byte[] body = json.getBytes(StandardCharsets.UTF_8);
                    exchange.getResponseHeaders().set("Content-Type", "application/json");
                    exchange.sendResponseHeaders(200, body.length);
                    exchange.getResponseBody().write(body);
                }
            });
            server.start();
            return server;
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }
}
