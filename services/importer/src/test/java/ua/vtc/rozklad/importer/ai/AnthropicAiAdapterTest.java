package ua.vtc.rozklad.importer.ai;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.anthropic.client.AnthropicClient;
import com.anthropic.client.okhttp.AnthropicOkHttpClient;
import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.Base64;
import java.util.List;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * The real SDK adapter against a local stub of the Messages API: request shape (model, effort,
 * JSON schema, base64 image before the instruction, API key header) and response handling
 * (thinking blocks skipped, usage, refusal, provider errors).
 */
class AnthropicAiAdapterTest {

    private final JsonMapper json = JsonMapper.builder().build();
    private final AtomicReference<String> requestBody = new AtomicReference<>();
    private final AtomicReference<String> apiKey = new AtomicReference<>();
    private final AtomicReference<String> betas = new AtomicReference<>();
    private final AtomicInteger calls = new AtomicInteger();
    private volatile long delayMillis;
    private volatile int status = 200;
    private volatile String responseBody;
    private HttpServer server;
    private AnthropicClient client;
    private AnthropicAiAdapter adapter;

    @BeforeEach
    void startStub() throws IOException {
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/v1/messages", exchange -> {
            calls.incrementAndGet();
            requestBody.set(new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8));
            if (delayMillis > 0) {
                try {
                    Thread.sleep(delayMillis);
                } catch (InterruptedException e) {
                    Thread.currentThread().interrupt();
                }
            }
            // SDK сам обирає схему автентифікації (x-api-key або Bearer) — перевіряємо лише, що ключ передано
            apiKey.set(exchange.getRequestHeaders().entrySet().stream()
                    .filter(header -> header.getKey().equalsIgnoreCase("x-api-key")
                            || header.getKey().equalsIgnoreCase("authorization"))
                    .map(header -> header.getValue().getFirst().replace("Bearer ", ""))
                    .findFirst().orElse(null));
            betas.set(exchange.getRequestHeaders().getFirst("anthropic-beta"));
            byte[] body = responseBody.getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().add("Content-Type", "application/json");
            exchange.sendResponseHeaders(status, body.length);
            try (OutputStream out = exchange.getResponseBody()) {
                out.write(body);
            }
        });
        server.setExecutor(java.util.concurrent.Executors.newCachedThreadPool());
        server.start();
        client = AnthropicOkHttpClient.builder()
                .apiKey("sk-ant-api03-test-only")
                .baseUrl("http://127.0.0.1:" + server.getAddress().getPort())
                .maxRetries(0)
                .timeout(Duration.ofSeconds(10))
                .build();
        adapter = new AnthropicAiAdapter(client);
    }

    @AfterEach
    void stopStub() {
        client.close();
        server.stop(0);
    }

    @Test
    void sendsSchemaEffortAndImageAndReadsTextAndUsage() throws Exception {
        responseBody = message("end_turn", "{\\\"number\\\":35}");

        AiResponse response = adapter.complete(request());

        assertThat(response.stop()).isEqualTo(AiResponse.Stop.COMPLETE);
        assertThat(response.text()).isEqualTo("{\"number\":35}");
        assertThat(response.model()).isEqualTo("claude-sonnet-5-5");
        assertThat(response.inputTokens()).isEqualTo(1240);
        assertThat(response.outputTokens()).isEqualTo(56);

        JsonNode sent = json.readTree(requestBody.get());
        assertThat(apiKey.get()).isEqualTo("sk-ant-api03-test-only");
        assertThat(sent.get("model").asString()).isEqualTo("claude-sonnet-5-5");
        assertThat(sent.get("max_tokens").asLong()).isEqualTo(16000);
        // D-F4: системний промпт — один стабільний блок із cache_control
        assertThat(sent.at("/system/0/type").asString()).isEqualTo("text");
        assertThat(sent.at("/system/0/text").asString()).isEqualTo("система");
        assertThat(sent.at("/system/0/cache_control/type").asString()).isEqualTo("ephemeral");
        assertThat(sent.has("fallbacks")).as("no fallback unless the model supports it").isFalse();
        assertThat(sent.has("thinking")).as("adaptive thinking is the model default").isFalse();
        assertThat(sent.has("tool_choice")).isFalse();
        assertThat(sent.at("/messages").size()).as("no prefill").isEqualTo(1);
        assertThat(sent.has("temperature")).isFalse();
        assertThat(sent.at("/output_config/effort").asString()).isEqualTo("medium");
        assertThat(sent.at("/output_config/format/type").asString()).isEqualTo("json_schema");
        assertThat(sent.at("/output_config/format/schema/additionalProperties").asBoolean(true)).isFalse();
        assertThat(sent.at("/output_config/format/schema/properties/number/anyOf/1/type").asString()).isEqualTo("null");
        JsonNode content = sent.at("/messages/0/content");
        assertThat(content.get(0).get("type").asString()).isEqualTo("image");
        assertThat(content.get(0).at("/source/type").asString()).isEqualTo("base64");
        assertThat(content.get(0).at("/source/media_type").asString()).isEqualTo("image/jpeg");
        assertThat(Base64.getDecoder().decode(content.get(0).at("/source/data").asString())).containsExactly(1, 2, 3);
        assertThat(content.get(1).get("type").asString()).isEqualTo("text");
        assertThat(content.get(1).get("text").asString()).isEqualTo("прочитай розпорядження");
    }

    @Test
    void cacheUsageIsReportedAsOneAttempt() {
        responseBody = message("end_turn", "{}");

        AiResponse response = adapter.complete(request());

        assertThat(response.attempts()).containsExactly(new AiResponse.Attempt("claude-sonnet-5-5", 1200, 40, 0, 56));
    }

    @Test
    void aFallbackModelGetsTheServerSideFallbackAndEveryAttemptIsBilled() throws Exception {
        responseBody = """
                {"id":"msg_test","type":"message","role":"assistant","model":"claude-sonnet-5",
                 "content":[{"type":"text","text":"{\\"part"},
                            {"type":"fallback","from":{"model":"claude-sonnet-5-5"},"to":{"model":"claude-sonnet-5"}},
                            {"type":"text","text":"{\\"number\\":7}"}],
                 "stop_reason":"end_turn","stop_sequence":null,
                 "usage":{"input_tokens":900,"output_tokens":30,"cache_creation_input_tokens":0,"cache_read_input_tokens":0,
                  "iterations":[
                   {"type":"message","model":"claude-sonnet-5-5","input_tokens":800,"output_tokens":5,
                    "cache_creation_input_tokens":100,"cache_read_input_tokens":0},
                   {"type":"fallback_message","model":"claude-sonnet-5","input_tokens":900,"output_tokens":30,
                    "cache_creation_input_tokens":0,"cache_read_input_tokens":0}]}}
                """;

        AiResponse response = adapter.complete(fallbackRequest());

        JsonNode sent = json.readTree(requestBody.get());
        assertThat(sent.get("fallbacks").asString()).isEqualTo("default");
        assertThat(betas.get()).contains("server-side-fallback-2026-07-01");
        assertThat(response.text()).as("only the text after the switch point").isEqualTo("{\"number\":7}");
        assertThat(response.model()).isEqualTo("claude-sonnet-5");
        assertThat(response.attempts()).containsExactly(
                new AiResponse.Attempt("claude-sonnet-5-5", 800, 100, 0, 5),
                new AiResponse.Attempt("claude-sonnet-5", 900, 0, 0, 30));
        assertThat(response.inputTokens()).isEqualTo(1800);
        assertThat(response.outputTokens()).isEqualTo(35);
    }

    @Test
    void anotherStopReasonIsUnexpected() {
        responseBody = message("pause_turn", "");
        assertThat(adapter.complete(request()).stop()).isEqualTo(AiResponse.Stop.UNEXPECTED);
        responseBody = message("tool_use", "");
        assertThat(adapter.complete(request()).stop()).isEqualTo(AiResponse.Stop.UNEXPECTED);
    }

    @Test
    void refusalAndMaxTokensAreMappedToStops() {
        responseBody = message("refusal", "");
        assertThat(adapter.complete(request()).stop()).isEqualTo(AiResponse.Stop.REFUSED);
        responseBody = message("max_tokens", "{\\\"rows\\\":[");
        assertThat(adapter.complete(request()).stop()).isEqualTo(AiResponse.Stop.TRUNCATED);
    }

    @Test
    void overloadIsUnavailableAndBadRequestIsAnExtractionError() {
        status = 529;
        responseBody = "{\"type\":\"error\",\"error\":{\"type\":\"overloaded_error\",\"message\":\"Overloaded\"}}";
        assertThatThrownBy(() -> adapter.complete(request())).isInstanceOf(AiUnavailableException.class)
                .hasMessageContaining("перевантажений");
        status = 400;
        responseBody = "{\"type\":\"error\",\"error\":{\"type\":\"invalid_request_error\",\"message\":\"bad schema\"}}";
        // r3-ui-real-32: людський текст без коду HTTP
        assertThatThrownBy(() -> adapter.complete(request())).isInstanceOf(AiExtractionException.class)
                .hasMessageContaining("налаштування розпізнавання").hasMessageNotContaining("HTTP");
        responseBody = "{\"type\":\"error\",\"error\":{\"type\":\"invalid_request_error\","
                + "\"message\":\"messages.0.content.0.image.source.base64.data: Could not process image\"}}";
        assertThatThrownBy(() -> adapter.complete(request())).isInstanceOf(AiExtractionException.class)
                .hasMessageContaining("не зміг прочитати цей файл").hasMessageNotContaining("HTTP");
    }

    /**
     * The bot waits 20 s for parse-absence: a stalled text call must give up well before that and
     * must not be retried, so the teacher still gets the rule-based answer. Document reading keeps the
     * long timeout.
     */
    @Test
    void absenceTextGivesUpQuicklyWithoutRetriesWhileDocumentsKeepTheLongTimeout() {
        AnthropicClient patient = AnthropicOkHttpClient.builder()
                .apiKey("sk-ant-api03-test-only")
                .baseUrl("http://127.0.0.1:" + server.getAddress().getPort())
                .maxRetries(2)
                .timeout(Duration.ofSeconds(30))
                .build();
        try {
            AnthropicAiAdapter quick = new AnthropicAiAdapter(patient, Duration.ofMillis(700));
            responseBody = message("end_turn", "{}");
            // первий виклик SDK у JVM довго ініціалізується; міряємо вже «теплий» клієнт
            quick.complete(absenceRequest());
            calls.set(0);
            delayMillis = 3000;

            long start = System.nanoTime();
            assertThatThrownBy(() -> quick.complete(absenceRequest())).isInstanceOf(AiUnavailableException.class);
            assertThat(Duration.ofNanos(System.nanoTime() - start)).isLessThan(Duration.ofMillis(2500));
            assertThat(calls.get()).as("no retry for an interactive call").isEqualTo(1);

            delayMillis = 1200;
            assertThat(quick.complete(request()).stop()).as("a document call waits longer")
                    .isEqualTo(AiResponse.Stop.COMPLETE);
        } finally {
            patient.close();
        }
    }

    /**
     * A document call is not retried after a timeout: the lost run may already be billed, and a hidden retry
     * would be billed again without the budget seeing it. The adapter reports it as a lost call.
     */
    @Test
    void aDocumentCallIsNotRetriedAfterATimeoutAndIsReportedAsLost() {
        AnthropicClient retrying = AnthropicOkHttpClient.builder()
                .apiKey("sk-ant-api03-test-only")
                .baseUrl("http://127.0.0.1:" + server.getAddress().getPort())
                .maxRetries(2)
                .timeout(Duration.ofMillis(800))
                .build();
        try {
            AnthropicAiAdapter documents = new AnthropicAiAdapter(retrying, Duration.ofMillis(800));
            responseBody = message("end_turn", "{}");
            documents.complete(request());
            calls.set(0);
            delayMillis = 2000;

            assertThatThrownBy(() -> documents.complete(request())).isInstanceOf(AiCallLostException.class);
            assertThat(calls.get()).as("no hidden retry of a document call").isEqualTo(1);
        } finally {
            retrying.close();
        }
    }

    /**
     * Wave 1f: core's assist calls (roster layout) wait up to 30 s, so the importer gives up at its own assist
     * timeout, without a retry, and answers with an error instead of a cut connection.
     */
    @Test
    void assistCallsHaveTheirOwnTimeoutWithoutRetries() {
        AnthropicClient retrying = AnthropicOkHttpClient.builder()
                .apiKey("sk-ant-api03-test-only")
                .baseUrl("http://127.0.0.1:" + server.getAddress().getPort())
                .maxRetries(2)
                .timeout(Duration.ofSeconds(30))
                .build();
        try {
            AnthropicAiAdapter split = new AnthropicAiAdapter(retrying, Duration.ofMillis(300),
                    Duration.ofMillis(1500));
            AiRequest layout = new AiRequest(AiPurpose.STUDENT_LIST_LAYOUT, "claude-haiku-5-5", "система",
                    List.of(), "{\"sheets\":[]}", AiSchemas.order(), 1000, "low");
            responseBody = message("end_turn", "{}");
            split.complete(layout);
            calls.set(0);

            delayMillis = 700;
            assertThat(split.complete(layout).stop()).as("longer than the interactive timeout is fine")
                    .isEqualTo(AiResponse.Stop.COMPLETE);
            delayMillis = 4000;
            long start = System.nanoTime();
            assertThatThrownBy(() -> split.complete(layout)).isInstanceOf(RuntimeException.class);
            assertThat(Duration.ofNanos(System.nanoTime() - start)).isLessThan(Duration.ofMillis(3500));
            assertThat(calls.get()).as("no retry of an assist call").isEqualTo(2);
        } finally {
            retrying.close();
        }
    }

    @Test
    void warmUpAsksTheFreeModelsApiAndNeverThrows() {
        java.util.List<String> asked = new java.util.concurrent.CopyOnWriteArrayList<>();
        server.createContext("/v1/models", exchange -> {
            asked.add(exchange.getRequestMethod() + " " + exchange.getRequestURI().getPath());
            byte[] body = (asked.size() == 1
                    ? "{\"type\":\"model\",\"id\":\"claude-haiku-5-5\",\"display_name\":\"Haiku\","
                            + "\"created_at\":\"2026-01-01T00:00:00Z\"}"
                    : "{\"type\":\"error\",\"error\":{\"type\":\"api_error\",\"message\":\"x\"}}")
                    .getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().add("Content-Type", "application/json");
            exchange.sendResponseHeaders(asked.size() == 1 ? 200 : 500, body.length);
            try (OutputStream out = exchange.getResponseBody()) {
                out.write(body);
            }
        });

        adapter.warmUp(List.of("claude-sonnet-5-5", "claude-haiku-5-5", "claude-haiku-5-5"));

        assertThat(asked).containsExactly("GET /v1/models/claude-haiku-5-5", "GET /v1/models/claude-sonnet-5-5");
        assertThat(calls.get()).as("no paid call").isZero();
    }

    private static AiRequest absenceRequest() {
        return new AiRequest(AiPurpose.ABSENCE_TEXT, "claude-haiku-5-5", "система", List.of(), "мене не буде",
                AiSchemas.order(), 1000, "low");
    }

    private static AiRequest fallbackRequest() {
        return new AiRequest(AiPurpose.TEXT_DRAFT, "claude-sonnet-5-5", "система", List.of(), "<input>{}</input>",
                AiSchemas.order(), 4000, "medium", true);
    }

    private static AiRequest request() {
        return new AiRequest(AiPurpose.ORDER_DOCUMENT, "claude-sonnet-5-5", "система",
                List.of(new AiDocument("image/jpeg", new byte[] {1, 2, 3})), "прочитай розпорядження",
                AiSchemas.order(), 16000, "medium");
    }

    private static String message(String stopReason, String text) {
        return """
                {"id":"msg_test","type":"message","role":"assistant","model":"claude-sonnet-5-5",
                 "content":[{"type":"thinking","thinking":"","signature":"sig"},{"type":"text","text":"%s"}],
                 "stop_reason":"%s","stop_sequence":null,
                 "usage":{"input_tokens":1200,"output_tokens":56,"cache_creation_input_tokens":40,"cache_read_input_tokens":0}}
                """.formatted(text, stopReason);
    }
}
