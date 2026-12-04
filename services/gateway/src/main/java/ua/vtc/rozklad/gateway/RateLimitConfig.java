package ua.vtc.rozklad.gateway;

import com.nimbusds.jose.jwk.JWK;
import com.nimbusds.jose.jwk.JWKMatcher;
import com.nimbusds.jose.jwk.JWKSelector;
import com.nimbusds.jose.jwk.JWKSet;
import com.nimbusds.jwt.SignedJWT;
import java.text.ParseException;
import java.time.Duration;
import java.util.List;
import java.util.function.Function;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.cloud.gateway.filter.ratelimit.KeyResolver;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.security.oauth2.core.DelegatingOAuth2TokenValidator;
import org.springframework.security.oauth2.jwt.JwtClaimNames;
import org.springframework.security.oauth2.jwt.JwtClaimValidator;
import org.springframework.security.oauth2.jwt.JwtValidators;
import org.springframework.security.oauth2.jwt.NimbusReactiveJwtDecoder;
import org.springframework.security.oauth2.jwt.ReactiveJwtDecoder;
import org.springframework.web.reactive.function.client.WebClient;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;

/**
 * Key of the Redis token buckets: the subject of a valid access token, otherwise the client address
 * ({@link ClientKeyResolver}). The gateway does not authorize anything (the services do); it checks the
 * token only so that a signed-in teacher has a bucket of their own and an anonymous flood from the same
 * address (the college NAT, a shared Wi-Fi) cannot lock them out.
 *
 * <p>The signing keys come from auth's JWKS, fetched once and kept for {@code app.rate-limit.jwks-ttl}. A
 * token with an unknown key id does not fetch them again: a client sending random {@code kid}s gets the
 * address key, not a request to auth per request. After a key rotation new tokens use the address key until
 * the keys expire here.
 */
@Configuration(proxyBeanMethods = false)
public class RateLimitConfig {

    /** A failed JWKS fetch is retried at most this often. */
    static final Duration JWKS_RETRY = Duration.ofSeconds(30);
    static final Duration JWKS_TIMEOUT = Duration.ofSeconds(5);

    @Bean
    KeyResolver clientKeyResolver(ReactiveJwtDecoder rateLimitTokenDecoder) {
        return new ClientKeyResolver(rateLimitTokenDecoder);
    }

    @Bean
    ReactiveJwtDecoder rateLimitTokenDecoder(@Value("${app.rate-limit.jwks-uri}") String jwksUri,
            @Value("${app.rate-limit.issuer}") String issuer,
            @Value("${app.rate-limit.audience}") String audience,
            @Value("${app.rate-limit.jwks-ttl:5m}") Duration jwksTtl) {
        return decoder(cachedKeys(WebClient.create(), jwksUri, jwksTtl), issuer, audience);
    }

    static NimbusReactiveJwtDecoder decoder(Function<SignedJWT, Flux<JWK>> keys, String issuer, String audience) {
        NimbusReactiveJwtDecoder decoder = NimbusReactiveJwtDecoder.withJwkSource(keys).build();
        decoder.setJwtValidator(new DelegatingOAuth2TokenValidator<>(
                JwtValidators.createDefaultWithIssuer(issuer),
                new JwtClaimValidator<List<String>>(JwtClaimNames.AUD,
                        aud -> aud != null && aud.contains(audience))));
        return decoder;
    }

    /** The JWKS of {@code uri}, kept for {@code ttl}; keys are picked by the token's header, never refetched. */
    static Function<SignedJWT, Flux<JWK>> cachedKeys(WebClient client, String uri, Duration ttl) {
        Mono<JWKSet> keys = client.get().uri(uri).retrieve().bodyToMono(String.class)
                .timeout(JWKS_TIMEOUT)
                .map(RateLimitConfig::parse)
                .cache(set -> ttl, error -> JWKS_RETRY, () -> JWKS_RETRY);
        return jwt -> {
            JWKMatcher matcher = JWKMatcher.forJWSHeader(jwt.getHeader());
            if (matcher == null) {
                return Flux.empty();
            }
            return keys.flatMapIterable(set -> new JWKSelector(matcher).select(set));
        };
    }

    private static JWKSet parse(String json) {
        try {
            return JWKSet.parse(json);
        } catch (ParseException e) {
            throw new IllegalStateException("auth answered a JWKS that does not parse", e);
        }
    }
}
