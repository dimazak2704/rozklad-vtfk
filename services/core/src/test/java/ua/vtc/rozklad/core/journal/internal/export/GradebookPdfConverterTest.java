package ua.vtc.rozklad.core.journal.internal.export;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.web.ErrorResponseException;
import org.springframework.web.client.RestClient;

/** {@link GradebookPdfConverter} against a real HTTP server playing notification's converter. */
class GradebookPdfConverterTest {

    private static final byte[] DOCX = "PK-docx".getBytes(StandardCharsets.US_ASCII);

    private HttpServer server;
    private GradebookPdfConverter converter;
    private final List<String> requests = new CopyOnWriteArrayList<>();
    private final List<String> bodies = new CopyOnWriteArrayList<>();
    private volatile int status = 200;
    private volatile byte[] answer = "%PDF-1.7".getBytes(StandardCharsets.US_ASCII);

    @BeforeEach
    void start() throws IOException {
        server = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0);
        server.createContext(GradebookPdfConverter.CONVERT_PATH, this::convert);
        server.start();
        converter = new GradebookPdfConverter(RestClient.builder()
                .baseUrl("http://127.0.0.1:" + server.getAddress().getPort()).build());
    }

    @AfterEach
    void stop() {
        server.stop(0);
    }

    @Test
    void theDocxGoesUpAsTheFilePartAndThePdfComesBack() {
        assertThat(new String(converter.toPdf(DOCX), StandardCharsets.US_ASCII)).isEqualTo("%PDF-1.7");
        assertThat(requests).containsExactly("POST " + GradebookPdfConverter.CONVERT_PATH + "?format=pdf&page=1");
        assertThat(bodies.getFirst()).contains("name=\"file\"").contains("PK-docx");
    }

    @Test
    void aDownOrRefusingConverterIsUnavailable() {
        for (int code : new int[] {401, 403, 404, 502, 503, 504}) {
            status = code;
            assertThatThrownBy(() -> converter.toPdf(DOCX)).isInstanceOfSatisfying(ErrorResponseException.class,
                    e -> {
                        assertThat(e.getStatusCode().value()).isEqualTo(503);
                        assertThat(e.getBody().getProperties()).containsEntry("code", "CONVERTER_UNAVAILABLE");
                    });
        }
    }

    @Test
    void tooLargeAndOtherFailuresHaveTheirOwnCodes() {
        status = 413;
        assertThatThrownBy(() -> converter.toPdf(DOCX)).isInstanceOfSatisfying(ErrorResponseException.class,
                e -> assertThat(e.getBody().getProperties()).containsEntry("code", "EXPORT_TOO_LARGE"));
        status = 500;
        assertThatThrownBy(() -> converter.toPdf(DOCX)).isInstanceOfSatisfying(ErrorResponseException.class,
                e -> {
                    assertThat(e.getStatusCode().value()).isEqualTo(502);
                    assertThat(e.getBody().getProperties()).containsEntry("code", "CONVERSION_FAILED");
                });
        status = 200;
        answer = new byte[0];
        assertThatThrownBy(() -> converter.toPdf(DOCX)).isInstanceOfSatisfying(ErrorResponseException.class,
                e -> assertThat(e.getBody().getProperties()).containsEntry("code", "CONVERSION_FAILED"));
    }

    @Test
    void anUnreachableConverterIsUnavailable() {
        server.stop(0);
        assertThatThrownBy(() -> converter.toPdf(DOCX)).isInstanceOfSatisfying(ErrorResponseException.class,
                e -> assertThat(e.getBody().getProperties()).containsEntry("code", "CONVERTER_UNAVAILABLE"));
    }

    private void convert(HttpExchange exchange) throws IOException {
        requests.add(exchange.getRequestMethod() + " " + exchange.getRequestURI());
        bodies.add(new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.ISO_8859_1));
        byte[] body = status == 200 ? answer : "{\"code\":\"X\"}".getBytes(StandardCharsets.US_ASCII);
        exchange.getResponseHeaders().add("Content-Type", status == 200 ? "application/pdf"
                : "application/problem+json");
        exchange.sendResponseHeaders(status, body.length == 0 ? -1 : body.length);
        if (body.length > 0) {
            exchange.getResponseBody().write(body);
        }
        exchange.close();
    }
}
