package ua.vtc.rozklad.core.reports.internal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.security.oauth2.client.InMemoryOAuth2AuthorizedClientService;
import org.springframework.security.oauth2.client.registration.ClientRegistration;
import org.springframework.security.oauth2.client.registration.InMemoryClientRegistrationRepository;
import org.springframework.security.oauth2.core.AuthorizationGrantType;
import org.springframework.web.ErrorResponseException;
import org.springframework.web.client.RestClient;
import tools.jackson.databind.json.JsonMapper;
import ua.vtc.rozklad.core.shared.http.ServiceRestClients;
import ua.vtc.rozklad.core.shared.http.ServicesProperties;

/**
 * {@link PdfClient} against a real HTTP server playing auth's token endpoint and notification's converter (the
 * contract of 0b-4a): the multipart upload with core's service token, the page count header, and how every
 * failure becomes a report problem.
 */
class PdfClientTest {

    private static final byte[] DOCX = "PK-docx-bytes".getBytes(StandardCharsets.US_ASCII);

    private HttpServer server;
    private URI base;
    private final List<String> requests = new CopyOnWriteArrayList<>();
    private final List<String> authorizations = new CopyOnWriteArrayList<>();
    private final List<String> bodies = new CopyOnWriteArrayList<>();
    private final AtomicInteger tokens = new AtomicInteger();
    private volatile int tokenStatus = 200;
    private volatile int status = 200;
    private volatile String contentType = "application/pdf";
    private volatile byte[] answer = "%PDF-1.7".getBytes(StandardCharsets.US_ASCII);
    private volatile String pageCount = "3";
    private PdfClient client;

    @BeforeEach
    void start() throws IOException {
        server = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0);
        server.createContext("/auth/oauth2/token", this::token);
        server.createContext(PdfClient.CONVERT_PATH, this::convert);
        server.start();
        base = URI.create("http://127.0.0.1:" + server.getAddress().getPort());
        client = client(base);
    }

    @AfterEach
    void stop() {
        server.stop(0);
    }

    @Test
    void aPdfIsAskedWithTheServiceTokenAndTheDocumentAsTheFilePart() {
        PdfClient.Converted pdf = client.toPdf(DOCX);

        assertThat(new String(pdf.content(), StandardCharsets.US_ASCII)).isEqualTo("%PDF-1.7");
        assertThat(pdf.pageCount()).isEqualTo(3);
        assertThat(requests).containsExactly("POST " + PdfClient.CONVERT_PATH + "?format=pdf&page=1");
        assertThat(authorizations).containsExactly("Bearer token-1");
        assertThat(bodies.getFirst()).contains("name=\"file\"").contains("filename=\"document\"")
                .contains("PK-docx-bytes");
    }

    @Test
    void aPageIsAskedAsPngAndAMissingPageCountMeansOnePage() {
        contentType = "image/png";
        answer = new byte[] {(byte) 0x89, 'P', 'N', 'G'};
        pageCount = null;

        PdfClient.Converted png = client.pageAsPng(DOCX, 2);

        assertThat(png.content()).hasSize(4);
        assertThat(png.pageCount()).isEqualTo(1);
        assertThat(requests).containsExactly("POST " + PdfClient.CONVERT_PATH + "?format=png&page=2");
        assertThatThrownBy(() -> client.pageAsPng(DOCX, 0)).isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    void aConverterWithoutLibreOfficeIsUnavailable() {
        problem(503, "CONVERTER_UNAVAILABLE", "");

        assertProblem(() -> client.toPdf(DOCX), 503, ReportProblems.CONVERTER_UNAVAILABLE);
    }

    @Test
    void anUnreachableConverterOrARefusedTokenIsUnavailable() {
        server.stop(0);
        assertProblem(() -> client(base).toPdf(DOCX), 503, ReportProblems.CONVERTER_UNAVAILABLE);
    }

    @Test
    void aTokenTheServiceDoesNotAcceptIsUnavailable() {
        problem(403, "", "");
        assertProblem(() -> client.toPdf(DOCX), 503, ReportProblems.CONVERTER_UNAVAILABLE);

        tokenStatus = 401;
        assertProblem(() -> client(base).toPdf(DOCX), 503, ReportProblems.CONVERTER_UNAVAILABLE);
    }

    @Test
    void aPagePastTheEndCarriesThePageCount() {
        problem(422, "PAGE_OUT_OF_RANGE", ",\"pageCount\":2");

        assertThatThrownBy(() -> client.pageAsPng(DOCX, 5)).isInstanceOfSatisfying(ErrorResponseException.class, e -> {
            assertThat(e.getStatusCode().value()).isEqualTo(422);
            assertThat(e.getBody().getProperties()).containsEntry("code", ReportProblems.PAGE_OUT_OF_RANGE)
                    .containsEntry("pageCount", 2);
        });
    }

    @Test
    void aTooLargeDocumentIsRefused() {
        problem(413, "DOCUMENT_TOO_LARGE", "");

        assertProblem(() -> client.toPdf(DOCX), 422, ReportProblems.TOO_LARGE);
    }

    @Test
    void aBrokenConversionOrAnEmptyAnswerFails() {
        status = 500;
        contentType = "text/plain";
        answer = "boom".getBytes(StandardCharsets.US_ASCII);
        assertProblem(() -> client.toPdf(DOCX), 502, ReportProblems.CONVERSION_FAILED);

        status = 200;
        contentType = "application/pdf";
        answer = new byte[0];
        assertProblem(() -> client.toPdf(DOCX), 502, ReportProblems.CONVERSION_FAILED);
    }

    private void problem(int code, String problemCode, String extra) {
        status = code;
        contentType = "application/problem+json";
        answer = ("{\"status\":" + code + ",\"code\":\"" + problemCode + "\"" + extra + "}")
                .getBytes(StandardCharsets.UTF_8);
    }

    private static void assertProblem(org.assertj.core.api.ThrowableAssert.ThrowingCallable call, int httpStatus,
                                      String code) {
        assertThatThrownBy(call).isInstanceOfSatisfying(ErrorResponseException.class, e -> {
            assertThat(e.getStatusCode().value()).isEqualTo(httpStatus);
            assertThat(e.getBody().getProperties()).containsEntry("code", code);
        });
    }

    private PdfClient client(URI target) {
        ClientRegistration registration = ClientRegistration.withRegistrationId(ServiceRestClients.SERVICE_REGISTRATION)
                .clientId("rozklad-core")
                .clientSecret("test-only-secret")
                .authorizationGrantType(AuthorizationGrantType.CLIENT_CREDENTIALS)
                .tokenUri(target.resolve("/auth/oauth2/token").toString())
                .build();
        var registrations = new InMemoryClientRegistrationRepository(registration);
        var properties = new ServicesProperties(target, target, Duration.ofSeconds(2));
        var clients = new ServiceRestClients(RestClient.builder(), registrations,
                new InMemoryOAuth2AuthorizedClientService(registrations), properties);
        var reports = new ReportsProperties(Duration.ofDays(7), 2, 16, Duration.ofSeconds(2), Duration.ofMinutes(15));
        return new PdfClient(clients, properties, reports, JsonMapper.builder().build());
    }

    private void token(HttpExchange exchange) throws IOException {
        exchange.getRequestBody().readAllBytes();
        if (tokenStatus != 200) {
            respond(exchange, tokenStatus, "application/json", "{\"error\":\"invalid_client\"}".getBytes(), null);
            return;
        }
        String body = "{\"access_token\":\"token-" + tokens.incrementAndGet()
                + "\",\"token_type\":\"Bearer\",\"expires_in\":300}";
        respond(exchange, 200, "application/json", body.getBytes(StandardCharsets.UTF_8), null);
    }

    private void convert(HttpExchange exchange) throws IOException {
        requests.add(exchange.getRequestMethod() + " " + exchange.getRequestURI());
        authorizations.add(exchange.getRequestHeaders().getFirst("Authorization"));
        bodies.add(new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.ISO_8859_1));
        respond(exchange, status, contentType, answer, status == 200 ? pageCount : null);
    }

    private static void respond(HttpExchange exchange, int code, String type, byte[] body, String pages)
            throws IOException {
        exchange.getResponseHeaders().set("Content-Type", type);
        if (pages != null) {
            exchange.getResponseHeaders().set(PdfClient.PAGE_COUNT_HEADER, pages);
        }
        exchange.sendResponseHeaders(code, body.length == 0 ? -1 : body.length);
        exchange.getResponseBody().write(body);
        exchange.close();
    }
}
