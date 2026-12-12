package ua.vtc.rozklad.gateway;

import java.net.InetSocketAddress;
import java.util.Optional;
import org.springframework.cloud.gateway.filter.ratelimit.KeyResolver;
import org.springframework.http.HttpHeaders;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.jwt.ReactiveJwtDecoder;
import org.springframework.web.server.ServerWebExchange;
import reactor.core.publisher.Mono;

/**
 * {@code sub:<subject>} for a request with a valid access token of auth, {@code ip:<address>} for anything
 * else (no token, a forged, expired or foreign one). The address is the client IP as the server sees it:
 * without a forward-headers strategy the socket address, so forwarding headers a client could forge are
 * ignored. In production Caddy is the only client and the gateway runs with
 * {@code SERVER_FORWARD_HEADERS_STRATEGY=native}: the address comes from the {@code X-Forwarded-For} Caddy
 * sets, so the bucket is per browser; Caddy strips a client's {@code Forwarded}, which Reactor Netty 1.3
 * preferred ({@code ForwardedClientRateLimitIT}).
 */
final class ClientKeyResolver implements KeyResolver {

    static final String UNKNOWN_CLIENT = "unknown";
    private static final String BEARER = "bearer ";

    private final ReactiveJwtDecoder decoder;

    ClientKeyResolver(ReactiveJwtDecoder decoder) {
        this.decoder = decoder;
    }

    @Override
    public Mono<String> resolve(ServerWebExchange exchange) {
        Mono<String> byAddress = Mono.fromSupplier(() -> "ip:" + address(exchange));
        String token = bearer(exchange.getRequest().getHeaders().getFirst(HttpHeaders.AUTHORIZATION));
        if (token == null) {
            return byAddress;
        }
        return decoder.decode(token)
                .mapNotNull(Jwt::getSubject)
                .filter(subject -> !subject.isBlank())
                .map(subject -> "sub:" + subject)
                .onErrorResume(error -> Mono.empty())
                .switchIfEmpty(byAddress);
    }

    private static String bearer(String header) {
        if (header == null || header.length() <= BEARER.length()
                || !header.regionMatches(true, 0, BEARER, 0, BEARER.length())) {
            return null;
        }
        String token = header.substring(BEARER.length()).strip();
        return token.isEmpty() ? null : token;
    }

    private static String address(ServerWebExchange exchange) {
        return Optional.ofNullable(exchange.getRequest().getRemoteAddress())
                .map(InetSocketAddress::getAddress)
                .map(address -> address.getHostAddress())
                .orElse(UNKNOWN_CLIENT);
    }
}
