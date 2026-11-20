package ua.vtc.rozklad.gateway;

import java.util.List;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.core.io.buffer.DataBuffer;
import org.springframework.core.io.buffer.DataBufferUtils;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.server.reactive.ServerHttpRequest;
import org.springframework.http.server.reactive.ServerHttpRequestDecorator;
import org.springframework.stereotype.Component;
import org.springframework.util.unit.DataSize;
import org.springframework.web.server.ServerWebExchange;
import org.springframework.web.server.WebFilter;
import org.springframework.web.server.WebFilterChain;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;

/**
 * Upper bound for request bodies before they reach a service. Uploads get {@code app.gateway.max-upload-size}:
 * everything to the importer ({@code /api/import/**}: files up to 20 MB, multipart limit 22 MB) and a
 * {@code multipart/form-data} request with a bearer token to the signed-in areas of core
 * ({@link #CORE_UPLOAD_PREFIXES}: group lists, Sheets journals, evidence photos; core's own limit is 20 MB per file,
 * 21 MB per request, and answers its own 413 ProblemDetail). Every other API body (JSON of at most a few hundred
 * kilobytes, and anything anonymous) gets {@code app.gateway.max-body-size}.
 * A declared {@code Content-Length} above the limit is answered 413 at once; a chunked body is
 * counted while it streams and cut off at the limit. Without this an anonymous client could make
 * core read and parse a 30 MB JSON on a public route.
 */
@Component
@Order(Ordered.HIGHEST_PRECEDENCE + 3)
public class RequestSizeFilter implements WebFilter {

    /** Areas of core that accept file uploads from a signed-in user (core checks the token and the role). */
    static final List<String> CORE_UPLOAD_PREFIXES = List.of("/api/admin/", "/api/me/", "/api/student/");

    private final GatewayErrorHandler errors;
    private final long maxBody;
    private final long maxUpload;

    public RequestSizeFilter(GatewayErrorHandler errors,
                             @Value("${app.gateway.max-body-size:2MB}") DataSize maxBody,
                             @Value("${app.gateway.max-upload-size:25MB}") DataSize maxUpload) {
        this.errors = errors;
        this.maxBody = maxBody.toBytes();
        this.maxUpload = maxUpload.toBytes();
    }

    @Override
    public Mono<Void> filter(ServerWebExchange exchange, WebFilterChain chain) {
        ServerHttpRequest request = exchange.getRequest();
        long limit = isUpload(request) ? maxUpload : maxBody;
        long declared = request.getHeaders().getContentLength();
        if (declared > limit) {
            return errors.write(exchange, exchange.getResponse(), tooLarge(limit));
        }
        if (declared >= 0) {
            return chain.filter(exchange);
        }
        return chain.filter(exchange.mutate().request(new LimitedBody(request, limit)).build());
    }

    private static boolean isUpload(ServerHttpRequest request) {
        String path = request.getPath().value();
        if (path.startsWith("/api/import/")) {
            return true;
        }
        MediaType type = request.getHeaders().getContentType();
        String authorization = request.getHeaders().getFirst(HttpHeaders.AUTHORIZATION);
        return type != null && MediaType.MULTIPART_FORM_DATA.includes(type)
                && authorization != null && authorization.regionMatches(true, 0, "Bearer ", 0, 7)
                && CORE_UPLOAD_PREFIXES.stream().anyMatch(path::startsWith);
    }

    static GatewayErrorHandler.Problem tooLarge(long limit) {
        return new GatewayErrorHandler.Problem(HttpStatus.CONTENT_TOO_LARGE, "payload-too-large",
                "Запит завеликий", "Тіло запиту більше за %d МБ.".formatted(Math.max(1, limit / (1024 * 1024))));
    }

    /** A chunked body that fails with {@link BodyTooLargeException} once it passes the limit. */
    private static final class LimitedBody extends ServerHttpRequestDecorator {

        private final long limit;

        LimitedBody(ServerHttpRequest delegate, long limit) {
            super(delegate);
            this.limit = limit;
        }

        @Override
        public Flux<DataBuffer> getBody() {
            long[] seen = {0};
            return super.getBody().handle((buffer, sink) -> {
                seen[0] += buffer.readableByteCount();
                if (seen[0] > limit) {
                    DataBufferUtils.release(buffer);
                    sink.error(new BodyTooLargeException(limit));
                } else {
                    sink.next(buffer);
                }
            });
        }
    }

    /** Mapped to 413 by {@link GatewayErrorHandler#classify}. */
    static final class BodyTooLargeException extends RuntimeException {

        private final long limit;

        BodyTooLargeException(long limit) {
            super("request body larger than " + limit + " bytes", null, false, false);
            this.limit = limit;
        }

        long limit() {
            return limit;
        }
    }
}
