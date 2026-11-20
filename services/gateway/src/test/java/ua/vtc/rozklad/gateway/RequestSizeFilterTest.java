package ua.vtc.rozklad.gateway;

import static org.assertj.core.api.Assertions.assertThat;

import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.concurrent.atomic.AtomicBoolean;
import org.junit.jupiter.api.Test;
import org.springframework.core.io.buffer.DataBuffer;
import org.springframework.core.io.buffer.DefaultDataBufferFactory;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.mock.http.server.reactive.MockServerHttpRequest;
import org.springframework.mock.web.server.MockServerWebExchange;
import org.springframework.util.unit.DataSize;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;
import reactor.test.StepVerifier;
import tools.jackson.databind.json.JsonMapper;

/**
 * A chunked body (no Content-Length) is counted while it streams and stopped at the limit; uploads (importer, and
 * signed-in multipart to core) get the upload limit, everything else the small body limit.
 */
class RequestSizeFilterTest {

    private final RequestSizeFilter filter = new RequestSizeFilter(new GatewayErrorHandler(JsonMapper.builder().build()),
            DataSize.ofBytes(10), DataSize.ofBytes(100));

    private static final long FIVE_MB = DataSize.ofMegabytes(5).toBytes();

    private final RequestSizeFilter realLimits = new RequestSizeFilter(
            new GatewayErrorHandler(JsonMapper.builder().build()), DataSize.ofMegabytes(2), DataSize.ofMegabytes(25));

    @Test
    void chunkedBodyAboveTheLimitFailsWhileStreaming() {
        MockServerWebExchange exchange = MockServerWebExchange.from(MockServerHttpRequest
                .method(HttpMethod.POST, "/api/public/invites/x/accept").body(chunks("{\"a\":", "\"0123456789\"}")));

        StepVerifier.create(filter.filter(exchange, consumingBody()))
                .expectErrorSatisfies(error -> {
                    assertThat(error).isInstanceOf(RequestSizeFilter.BodyTooLargeException.class);
                    assertThat(GatewayErrorHandler.classify(error).status().value()).isEqualTo(413);
                })
                .verify();
    }

    @Test
    void chunkedBodyWithinTheLimitPasses() {
        MockServerWebExchange exchange = MockServerWebExchange.from(MockServerHttpRequest
                .method(HttpMethod.POST, "/api/import/jobs").body(chunks("0123456789", "0123456789")));

        StepVerifier.create(filter.filter(exchange, consumingBody())).verifyComplete();
    }

    @Test
    void aSignedInMultipartUploadToCorePassesWithTheUploadLimit() {
        for (String path : List.of("/api/admin/students/import/preview",
                "/api/me/journal/gradebooks/7/migration/preview", "/api/student/claims/3/evidence")) {
            MockServerWebExchange exchange = declared(path, MediaType.MULTIPART_FORM_DATA, "Bearer token", FIVE_MB);

            assertThat(passes(exchange)).as(path).isTrue();
            assertThat(exchange.getResponse().getStatusCode()).as(path).isNull();
        }
    }

    @Test
    void aJsonOrAnonymousOrPublicBodyKeepsTheSmallLimit() {
        assertThat(passes(declared("/api/admin/students", MediaType.APPLICATION_JSON, "Bearer token", FIVE_MB)))
                .as("JSON to core").isFalse();
        assertThat(passes(declared("/api/me/journal/gradebooks/7/migration/preview", MediaType.MULTIPART_FORM_DATA,
                null, FIVE_MB))).as("no token").isFalse();
        assertThat(passes(declared("/api/public/feedback", MediaType.MULTIPART_FORM_DATA, "Bearer token", FIVE_MB)))
                .as("public route").isFalse();
        MockServerWebExchange refused = declared("/api/student/claims/3/evidence", MediaType.MULTIPART_FORM_DATA,
                "Basic x", FIVE_MB);
        assertThat(passes(refused)).as("not a bearer token").isFalse();
        assertThat(refused.getResponse().getStatusCode()).isEqualTo(HttpStatus.CONTENT_TOO_LARGE);
    }

    @Test
    void aCoreUploadAboveTheUploadLimitIsRefusedAtOnce() {
        assertThat(passes(declared("/api/me/journal/gradebooks/7/migration/preview", MediaType.MULTIPART_FORM_DATA,
                "Bearer token", DataSize.ofMegabytes(26).toBytes()))).isFalse();
    }

    private static MockServerWebExchange declared(String path, MediaType type, String authorization, long length) {
        MockServerHttpRequest.BaseBuilder<?> request = MockServerHttpRequest.post(path).contentType(type)
                .contentLength(length);
        if (authorization != null) {
            request.header(HttpHeaders.AUTHORIZATION, authorization);
        }
        return MockServerWebExchange.from(request);
    }

    /** Whether the declared body reached the next filter (the routed service). */
    private boolean passes(MockServerWebExchange exchange) {
        AtomicBoolean reached = new AtomicBoolean();
        realLimits.filter(exchange, next -> {
            reached.set(true);
            return Mono.empty();
        }).block();
        return reached.get();
    }

    private static Flux<DataBuffer> chunks(String... parts) {
        return Flux.fromArray(parts)
                .map(part -> DefaultDataBufferFactory.sharedInstance.wrap(part.getBytes(StandardCharsets.UTF_8)));
    }

    private static org.springframework.web.server.WebFilterChain consumingBody() {
        return exchange -> exchange.getRequest().getBody().then(Mono.empty());
    }
}
