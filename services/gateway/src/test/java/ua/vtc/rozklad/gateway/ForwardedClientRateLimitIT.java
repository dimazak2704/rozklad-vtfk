package ua.vtc.rozklad.gateway;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.ArrayList;
import java.util.List;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webtestclient.autoconfigure.AutoConfigureWebTestClient;
import org.springframework.context.annotation.Import;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.reactive.server.WebTestClient;

/**
 * Production runs the gateway behind Caddy with {@code SERVER_FORWARD_HEADERS_STRATEGY=native}: Caddy sets
 * {@code X-Forwarded-For} to the browser's address and strips a client's {@code Forwarded}. The public limit
 * must then be per browser, not one bucket for everything that comes through Caddy.
 */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
        properties = {"PUBLIC_RATE_LIMIT_PER_SECOND=1", "PUBLIC_RATE_LIMIT_BURST=3",
                "server.forward-headers-strategy=native"})
@AutoConfigureWebTestClient
@Import(RedisTestcontainersConfiguration.class)
class ForwardedClientRateLimitIT {

    private static final FakeService CORE = new FakeService("core");

    @Autowired
    private WebTestClient client;

    @DynamicPropertySource
    static void services(DynamicPropertyRegistry registry) {
        registry.add("CORE_URL", CORE::baseUrl);
    }

    @AfterAll
    static void stopServices() {
        CORE.close();
    }

    @Test
    void eachForwardedClientHasItsOwnBucket() {
        assertThat(burst("X-Forwarded-For", "203.0.113.10")).as("one browser over the limit").contains(429);

        // інший браузер через того самого Caddy (той самий сокет) має свій ліміт
        assertThat(burst("X-Forwarded-For", "203.0.113.11")).startsWith(200, 200, 200);
    }

    /**
     * Reactor Netty 1.4 (Spring Boot 4.2) takes the client address from {@code X-Forwarded-For} when it is
     * present, so behind Caddy a client's own RFC 7239 {@code Forwarded} no longer picks its bucket (1.3 preferred
     * {@code Forwarded}). If an upgrade changes the precedence back, this test tells.
     */
    @Test
    void xForwardedForWinsOverAClientsForwardedHeader() {
        assertThat(burst("X-Forwarded-For", "203.0.113.20")).contains(429);

        List<Integer> spoofed = new ArrayList<>();
        for (int i = 0; i < 3; i++) {
            spoofed.add(client.get().uri("/api/public/meta")
                    .header("X-Forwarded-For", "203.0.113.20")
                    .header("Forwarded", "for=198.51.100.7")
                    .exchange().returnResult(String.class).getStatus().value());
        }
        // The bucket refills at 1 request/s while the test runs, so a slow runner may see one 200 among them
        // ([429, 200, 429] on CI). The invariant is that the spoofed header buys no fresh bucket, which would
        // answer the first three requests 200, 200, 200. One second of refill gives at most one token.
        assertThat(spoofed).isSubsetOf(200, 429);
        assertThat(spoofed).as("a fresh bucket would answer 200 three times").filteredOn(status -> status == 200)
                .hasSizeLessThanOrEqualTo(1);
    }

    /**
     * Reactor Netty 1.4 does not take the client address from {@code Forwarded} at all: requests with different
     * forged {@code for=} values share one bucket (here the test client's socket). The Caddyfile still strips the
     * client's {@code Forwarded} (strip_client_forwarding) in case a later version reads it again.
     */
    @Test
    void forgedForwardedAloneGetsNoFreshBucket() {
        assertThat(burst("Forwarded", "for=198.51.100.8")).contains(429);

        assertThat(burst("Forwarded", "for=198.51.100.9")).contains(429);
    }

    private List<Integer> burst(String header, String value) {
        List<Integer> statuses = new ArrayList<>();
        for (int i = 0; i < 8; i++) {
            statuses.add(client.get().uri("/api/public/meta").header(header, value).exchange()
                    .returnResult(String.class).getStatus().value());
        }
        return statuses;
    }
}
