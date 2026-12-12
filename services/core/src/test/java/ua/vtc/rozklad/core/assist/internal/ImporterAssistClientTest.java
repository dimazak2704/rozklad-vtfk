package ua.vtc.rozklad.core.assist.internal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.web.client.RestClient;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import ua.vtc.rozklad.core.assist.AssistException;
import ua.vtc.rozklad.core.assist.AssistMode;
import ua.vtc.rozklad.core.assist.AssistPurpose;

/** {@link ImporterAssistClient} against a real HTTP server playing the importer: wire body, answers, failures. */
class ImporterAssistClientTest {

    private static final JsonMapper JSON = JsonMapper.builder().build();
    private static final AssistGateway.Guard GUARD =
            new AssistGateway.Guard("salt-1", List.of("aa", "bb"), List.of("[S1]", "[NAME]"));

    private HttpServer server;
    private ImporterAssistClient client;
    private final List<String> requests = new CopyOnWriteArrayList<>();
    private volatile int status = 200;
    private volatile String answer = "{\"output\":{\"text\":\"[S1] ok\"},\"mode\":\"DEMO\"}";
    private volatile long delayMillis;

    @BeforeEach
    void start() throws IOException {
        server = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0);
        server.createContext("/api/import/ai/assist", this::handle);
        server.start();
        var factory = new JdkClientHttpRequestFactory();
        factory.setReadTimeout(Duration.ofMillis(500));
        RestClient rest = RestClient.builder().requestFactory(factory)
                .baseUrl("http://127.0.0.1:" + server.getAddress().getPort()).build();
        client = new ImporterAssistClient(rest, JSON);
    }

    @AfterEach
    void stop() {
        server.stop(0);
    }

    private void handle(HttpExchange exchange) throws IOException {
        requests.add(exchange.getRequestMethod() + " " + exchange.getRequestURI() + " "
                + new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8));
        if (delayMillis > 0) {
            try {
                Thread.sleep(delayMillis);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            }
        }
        byte[] body = answer.getBytes(StandardCharsets.UTF_8);
        exchange.getResponseHeaders().add("Content-Type", "application/json");
        exchange.sendResponseHeaders(status, body.length == 0 ? -1 : body.length);
        if (body.length > 0) {
            exchange.getResponseBody().write(body);
        }
        exchange.close();
    }

    @Test
    void sendsTheMaskedInputWithTheGuardAndReadsTheAnswer() {
        JsonNode input = JSON.readTree("{\"rows\":[\"[S1]\"]}");
        AssistGateway.Answer result = client.ask(AssistPurpose.STUDENT_LIST_LAYOUT, input, GUARD);

        assertThat(result.mode()).isEqualTo(AssistMode.DEMO);
        assertThat(result.output().toString()).isEqualTo("{\"text\":\"[S1] ok\"}");
        assertThat(requests).singleElement().satisfies(request -> {
            assertThat(request).startsWith("POST /api/import/ai/assist/STUDENT_LIST_LAYOUT ");
            JsonNode body = JSON.readTree(request.substring(request.indexOf('{')));
            assertThat(body.toString()).isEqualTo("{\"input\":{\"rows\":[\"[S1]\"]},\"guard\":{\"salt\":\"salt-1\","
                    + "\"hashes\":[\"aa\",\"bb\"],\"allowlist\":[\"[S1]\",\"[NAME]\"]}}");
        });
    }

    @Test
    void anAnswerWithoutModeCountsAsLive() {
        answer = "{\"output\":[1,2]}";
        assertThat(client.ask(AssistPurpose.PROGRAM_TOPICS, JSON.readTree("\"x\""), GUARD).mode())
                .isEqualTo(AssistMode.LIVE);
    }

    @ParameterizedTest
    @CsvSource(delimiter = '|', value = {
            "422|{\"code\":\"AI_PAYLOAD_REJECTED\"}|AI_PAYLOAD_REJECTED",
            "429|{\"type\":\"urn:rozklad:problem:ai-budget-exceeded\"}|AI_BUDGET_EXCEEDED",
            "502|{}|AI_ANSWER_INVALID",
            "503|{\"type\":\"urn:rozklad:problem:ai-disabled\"}|AI_DISABLED",
            "503|{\"code\":\"AI_UNAVAILABLE\"}|AI_UNAVAILABLE",
            "503|not json|AI_UNAVAILABLE",
            "500|{}|AI_UNAVAILABLE",
            "404|{}|AI_UNAVAILABLE",
            "403|{}|AI_UNAVAILABLE",
            "400|{}|AI_UNAVAILABLE"})
    void importerFailuresMapToCoreCodes(int importerStatus, String body, String code) {
        status = importerStatus;
        answer = body;
        assertThatThrownBy(() -> client.ask(AssistPurpose.TEXT_DRAFT, JSON.readTree("\"x\""), GUARD))
                .isInstanceOfSatisfying(AssistException.class, e -> assertThat(e.code()).isEqualTo(code));
    }

    @ParameterizedTest
    @CsvSource(delimiter = '|', value = {"{\"mode\":\"LIVE\"}", "not json", "{\"output\":null}", "[1]", "''"})
    void anAnswerWithoutUsableOutputIsInvalid(String body) {
        answer = body;
        assertThatThrownBy(() -> client.ask(AssistPurpose.TEXT_DRAFT, JSON.readTree("\"x\""), GUARD))
                .isInstanceOfSatisfying(AssistException.class,
                        e -> assertThat(e.code()).isEqualTo(AssistException.AI_ANSWER_INVALID));
    }

    @Test
    void aSlowImporterIsARetryableTimeoutWithRetryAfter() {
        delayMillis = 1500;
        assertThatThrownBy(() -> client.ask(AssistPurpose.TEXT_DRAFT, JSON.readTree("\"x\""), GUARD))
                .isInstanceOfSatisfying(AssistException.class, e -> {
                    assertThat(e.code()).isEqualTo(AssistException.AI_UNAVAILABLE);
                    assertThat(e.retryable()).isTrue();
                    assertThat(e.getStatusCode().value()).isEqualTo(503);
                    assertThat(e.getHeaders().getFirst("Retry-After"))
                            .isEqualTo(Integer.toString(AssistException.RETRY_AFTER_SECONDS));
                    assertThat(e.getBody().getProperties()).containsEntry("retryable", true);
                    assertThat(e.getBody().getDetail()).contains("Спробуйте ще раз");
                });
    }

    @Test
    void aGatewayTimeoutBetweenTheServicesIsTheSameRetryableTimeout() {
        status = 504;
        answer = "{}";
        assertThatThrownBy(() -> client.ask(AssistPurpose.TEXT_DRAFT, JSON.readTree("\"x\""), GUARD))
                .isInstanceOfSatisfying(AssistException.class, e -> {
                    assertThat(e.code()).isEqualTo(AssistException.AI_UNAVAILABLE);
                    assertThat(e.getHeaders().getFirst("Retry-After")).isNotNull();
                });
    }

    @Test
    void theModeRequestHasItsOwnShortTimeout() throws IOException {
        var slow = new JdkClientHttpRequestFactory();
        slow.setReadTimeout(Duration.ofSeconds(5));
        var fast = new JdkClientHttpRequestFactory();
        fast.setReadTimeout(Duration.ofMillis(200));
        String base = "http://127.0.0.1:" + server.getAddress().getPort();
        ImporterAssistClient split = new ImporterAssistClient(
                RestClient.builder().requestFactory(slow).baseUrl(base).build(),
                RestClient.builder().requestFactory(fast).baseUrl(base).build(), JSON);
        delayMillis = 600;

        assertThatThrownBy(split::status).isInstanceOfSatisfying(AssistException.class,
                e -> assertThat(e.code()).isEqualTo(AssistException.AI_UNAVAILABLE));
        // AI-виклик чекає довше за запит режиму й отримує відповідь
        assertThat(split.ask(AssistPurpose.TEXT_DRAFT, JSON.readTree("\"x\""), GUARD).mode())
                .isEqualTo(AssistMode.DEMO);
    }

    @Test
    void timeoutsAreFoundAnywhereInTheCauseChain() {
        assertThat(ImporterAssistClient.timedOut(new RuntimeException(new java.net.SocketTimeoutException()))).isTrue();
        assertThat(ImporterAssistClient.timedOut(new RuntimeException(new java.net.http.HttpTimeoutException("t"))))
                .isTrue();
        assertThat(ImporterAssistClient.timedOut(new java.net.http.HttpConnectTimeoutException("c"))).isTrue();
        assertThat(ImporterAssistClient.timedOut(new RuntimeException(new java.net.ConnectException()))).isFalse();
    }

    @Test
    void aRefusedConnectionIsUnavailableButNotATimeout() {
        server.stop(0);
        assertThatThrownBy(() -> client.ask(AssistPurpose.TEXT_DRAFT, JSON.readTree("\"x\""), GUARD))
                .isInstanceOfSatisfying(AssistException.class, e -> {
                    assertThat(e.code()).isEqualTo(AssistException.AI_UNAVAILABLE);
                    assertThat(e.retryable()).isTrue();
                    assertThat(e.getHeaders().getFirst("Retry-After")).isNull();
                });
    }

    @Test
    void aStoppedImporterIsUnavailable() {
        server.stop(0);
        assertThatThrownBy(client::status).isInstanceOfSatisfying(AssistException.class,
                e -> assertThat(e.code()).isEqualTo(AssistException.AI_UNAVAILABLE));
    }

    @ParameterizedTest
    @CsvSource(delimiter = '|', value = {
            "{\"mode\":\"LIVE\"}|LIVE", "{\"mode\":\"demo\"}|DEMO", "{\"mode\":\"OFF\"}|OFF",
            "{\"provider\":\"anthropic\"}|LIVE", "{\"provider\":\"disabled\"}|OFF", "{}|OFF"})
    void statusReadsTheProviderMode(String body, AssistMode mode) {
        answer = body;
        assertThat(client.status()).isEqualTo(mode);
        assertThat(requests).singleElement().asString().startsWith("GET /api/import/ai/assist/status");
    }

    @Test
    void statusThatIsNotJsonIsUnavailable() {
        answer = "<html>";
        assertThatThrownBy(client::status).isInstanceOfSatisfying(AssistException.class,
                e -> assertThat(e.code()).isEqualTo(AssistException.AI_UNAVAILABLE));
    }
}
