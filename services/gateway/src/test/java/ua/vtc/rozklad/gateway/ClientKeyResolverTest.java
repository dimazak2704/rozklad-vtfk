package ua.vtc.rozklad.gateway;

import static org.assertj.core.api.Assertions.assertThat;

import com.nimbusds.jose.JOSEException;
import com.nimbusds.jose.JWSAlgorithm;
import com.nimbusds.jose.JWSHeader;
import com.nimbusds.jose.crypto.RSASSASigner;
import com.nimbusds.jose.jwk.JWKSet;
import com.nimbusds.jose.jwk.RSAKey;
import com.nimbusds.jose.jwk.gen.RSAKeyGenerator;
import com.nimbusds.jwt.JWTClaimsSet;
import com.nimbusds.jwt.SignedJWT;
import java.net.InetSocketAddress;
import java.time.Duration;
import java.time.Instant;
import java.util.Date;
import java.util.List;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.mock.http.server.reactive.MockServerHttpRequest;
import org.springframework.mock.web.server.MockServerWebExchange;
import org.springframework.web.reactive.function.client.ClientResponse;
import org.springframework.web.reactive.function.client.WebClient;
import reactor.core.publisher.Mono;

/** The bucket key: the subject of a valid token of auth, the client address for anything else. */
class ClientKeyResolverTest {

    private static final String ISSUER = "https://rozklad.test/auth";
    private static final String AUDIENCE = "rozklad-api";

    private static RSAKey key;
    private static RSAKey foreignKey;

    private final AtomicInteger jwksFetches = new AtomicInteger();
    private final ClientKeyResolver resolver = new ClientKeyResolver(RateLimitConfig.decoder(
            RateLimitConfig.cachedKeys(jwks(), "http://auth/jwks", Duration.ofMinutes(5)), ISSUER, AUDIENCE));

    @BeforeAll
    static void keys() throws JOSEException {
        key = new RSAKeyGenerator(2048).keyID("k1").generate();
        foreignKey = new RSAKeyGenerator(2048).keyID("k1").generate();
    }

    @Test
    void aValidTokenIsKeyedByItsSubject() throws JOSEException {
        assertThat(resolve(token(key, "k1", ISSUER, AUDIENCE, Instant.now().plusSeconds(300), "teacher-1")))
                .isEqualTo("sub:teacher-1");
        assertThat(resolve(token(key, "k1", ISSUER, AUDIENCE, Instant.now().plusSeconds(300), "teacher-2")))
                .isEqualTo("sub:teacher-2");
        assertThat(jwksFetches).as("the keys are fetched once").hasValue(1);
    }

    @Test
    void withoutATokenTheAddressIsTheKey() {
        assertThat(resolver.resolve(exchange(null)).block()).isEqualTo("ip:192.0.2.5");
        assertThat(resolver.resolve(exchange("Basic dXNlcjpwYXNz")).block()).isEqualTo("ip:192.0.2.5");
        assertThat(resolver.resolve(exchange("Bearer ")).block()).isEqualTo("ip:192.0.2.5");
    }

    @Test
    void aForgedOrForeignTokenGetsNoBucketOfItsOwn() throws JOSEException {
        Instant later = Instant.now().plusSeconds(300);
        assertThat(resolve("not-a-jwt")).isEqualTo("ip:192.0.2.5");
        assertThat(resolve(token(foreignKey, "k1", ISSUER, AUDIENCE, later, "x"))).as("another signer")
                .isEqualTo("ip:192.0.2.5");
        assertThat(resolve(token(key, "k1", "https://evil.test/auth", AUDIENCE, later, "x"))).as("another issuer")
                .isEqualTo("ip:192.0.2.5");
        assertThat(resolve(token(key, "k1", ISSUER, "other-api", later, "x"))).as("another audience")
                .isEqualTo("ip:192.0.2.5");
        assertThat(resolve(token(key, "k1", ISSUER, AUDIENCE, Instant.now().minusSeconds(600), "x")))
                .as("expired").isEqualTo("ip:192.0.2.5");
    }

    @Test
    void unknownKeyIdsDoNotFetchTheKeysAgain() throws JOSEException {
        Instant later = Instant.now().plusSeconds(300);
        for (int i = 0; i < 20; i++) {
            assertThat(resolve(token(key, "random-" + i, ISSUER, AUDIENCE, later, "x"))).isEqualTo("ip:192.0.2.5");
        }
        assertThat(jwksFetches).hasValue(1);
    }

    @Test
    void whenAuthIsDownTheAddressIsTheKey() throws JOSEException {
        WebClient down = WebClient.builder()
                .exchangeFunction(request -> Mono.just(ClientResponse.create(HttpStatus.SERVICE_UNAVAILABLE).build()))
                .build();
        ClientKeyResolver withoutKeys = new ClientKeyResolver(RateLimitConfig.decoder(
                RateLimitConfig.cachedKeys(down, "http://auth/jwks", Duration.ofMinutes(5)), ISSUER, AUDIENCE));

        String token = token(key, "k1", ISSUER, AUDIENCE, Instant.now().plusSeconds(300), "teacher-1");
        assertThat(withoutKeys.resolve(exchange("Bearer " + token)).block()).isEqualTo("ip:192.0.2.5");
    }

    private String resolve(String token) {
        return resolver.resolve(exchange("Bearer " + token)).block();
    }

    private WebClient jwks() {
        String json = new JWKSet(key.toPublicJWK()).toString();
        return WebClient.builder().exchangeFunction(request -> {
            jwksFetches.incrementAndGet();
            return Mono.just(ClientResponse.create(HttpStatus.OK)
                    .header(HttpHeaders.CONTENT_TYPE, "application/json").body(json).build());
        }).build();
    }

    private static MockServerWebExchange exchange(String authorization) {
        MockServerHttpRequest.BaseBuilder<?> request = MockServerHttpRequest.get("/api/admin/teachers")
                .remoteAddress(new InetSocketAddress("192.0.2.5", 50000));
        if (authorization != null) {
            request.header(HttpHeaders.AUTHORIZATION, authorization);
        }
        return MockServerWebExchange.from(request);
    }

    static String token(RSAKey signer, String kid, String issuer, String audience, Instant expires, String subject)
            throws JOSEException {
        SignedJWT jwt = new SignedJWT(new JWSHeader.Builder(JWSAlgorithm.RS256).keyID(kid).build(),
                new JWTClaimsSet.Builder().issuer(issuer).audience(List.of(audience)).subject(subject)
                        .issueTime(Date.from(expires.minusSeconds(300))).expirationTime(Date.from(expires)).build());
        jwt.sign(new RSASSASigner(signer));
        return jwt.serialize();
    }
}
