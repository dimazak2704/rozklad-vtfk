package ua.vtc.rozklad.core.assist.internal;

import java.util.Locale;
import java.util.Objects;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.oauth2.core.OAuth2AuthorizationException;
import org.springframework.web.client.ResourceAccessException;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientException;
import org.springframework.web.client.RestClientResponseException;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ObjectNode;
import ua.vtc.rozklad.core.assist.AssistException;
import ua.vtc.rozklad.core.assist.AssistMode;
import ua.vtc.rozklad.core.assist.AssistPurpose;

/**
 * The importer's assist API over HTTP with core's {@code SERVICE_CORE} token (a {@link RestClient} from
 * {@code ServiceRestClients}, 10 s). Wire contract (docs/diploma/handoff/0b-5b.md):
 * <pre>
 * POST /api/import/ai/assist/{PURPOSE}
 *   {"input": &lt;masked JSON&gt;, "guard": {"salt": "…", "hashes": ["32 hex", …], "allowlist": ["[S1]", "[NAME]", …]}}
 *   200 {"output": &lt;JSON&gt;, "mode": "LIVE" | "DEMO", …}
 *   422 guard rejected · 429 budget · 502 answer outside the schema · 503 no provider / provider down
 * GET /api/import/ai/assist/status → 200 {"mode": "LIVE" | "DEMO" | "OFF"}
 * </pre>
 * Bodies are never logged: they are masked, but still about students.
 */
public class ImporterAssistClient implements AssistGateway {

    private static final Logger log = LoggerFactory.getLogger(ImporterAssistClient.class);
    static final String ASSIST_PATH = "/api/import/ai/assist/{purpose}";
    static final String STATUS_PATH = "/api/import/ai/assist/status";

    private final RestClient importer;
    private final JsonMapper json;

    public ImporterAssistClient(RestClient importer, JsonMapper json) {
        this.importer = Objects.requireNonNull(importer, "importer");
        this.json = Objects.requireNonNull(json, "json");
    }

    @Override
    public Answer ask(AssistPurpose purpose, JsonNode maskedInput, Guard guard) {
        ObjectNode body = json.createObjectNode();
        body.set("input", maskedInput);
        ObjectNode guardNode = body.putObject("guard");
        guardNode.put("salt", guard.salt());
        guard.hashes().forEach(guardNode.putArray("hashes")::add);
        guard.allowlist().forEach(guardNode.putArray("allowlist")::add);

        String answer = exchange(purpose.name(), () -> importer.post()
                .uri(ASSIST_PATH, purpose.name())
                .contentType(MediaType.APPLICATION_JSON)
                .accept(MediaType.APPLICATION_JSON)
                .body(json.writeValueAsString(body))
                .retrieve()
                .toEntity(String.class));
        JsonNode parsed = parse(answer);
        JsonNode output = parsed.get("output");
        if (output == null || output.isNull() || output.isMissingNode()) {
            log.warn("Importer assist answer for {} has no output", purpose);
            throw AssistException.answerInvalid();
        }
        AssistMode mode = mode(parsed);
        return new Answer(output, mode == AssistMode.OFF ? AssistMode.LIVE : mode);
    }

    @Override
    public AssistMode status() {
        String answer = exchange("status", () -> importer.get()
                .uri(STATUS_PATH)
                .accept(MediaType.APPLICATION_JSON)
                .retrieve()
                .toEntity(String.class));
        try {
            return mode(json.readTree(answer));
        } catch (JacksonException e) {
            log.warn("Importer assist status is not JSON");
            throw AssistException.unavailable(e);
        }
    }

    private String exchange(String what, java.util.function.Supplier<ResponseEntity<String>> call) {
        try {
            ResponseEntity<String> response = call.get();
            String body = response.getBody();
            return body == null ? "" : body;
        } catch (RestClientResponseException e) {
            throw mapStatus(what, e);
        } catch (ResourceAccessException | OAuth2AuthorizationException e) {
            log.warn("Importer assist {} unreachable: {}", what, e.getClass().getSimpleName());
            throw AssistException.unavailable(e);
        } catch (RestClientException e) {
            log.warn("Importer assist {} failed: {}", what, e.getClass().getSimpleName());
            throw AssistException.unavailable(e);
        }
    }

    private AssistException mapStatus(String what, RestClientResponseException e) {
        int status = e.getStatusCode().value();
        return switch (status) {
            case 422 -> AssistException.payloadRejected();
            case 429 -> AssistException.budgetExceeded();
            case 502 -> AssistException.answerInvalid();
            case 503 -> disabledProblem(e.getResponseBodyAsString())
                    ? AssistException.providerOff() : AssistException.unavailable(e);
            default -> {
                // 400/401/403/404: core і імпортер розійшлися в контракті чи токені — це помилка конфігурації
                log.error("Importer assist {} answered HTTP {}", what, status);
                yield AssistException.unavailable(e);
            }
        };
    }

    /** A 503 that says «no provider» (a problem {@code code} or {@code type} with «disabled»). */
    private boolean disabledProblem(String body) {
        if (body == null || body.isBlank()) {
            return false;
        }
        try {
            JsonNode problem = json.readTree(body);
            String code = text(problem, "code") + " " + text(problem, "type");
            return code.toLowerCase(Locale.ROOT).contains("disabled");
        } catch (JacksonException e) {
            return false;
        }
    }

    private JsonNode parse(String body) {
        try {
            JsonNode parsed = json.readTree(body);
            if (parsed == null || !parsed.isObject()) {
                throw AssistException.answerInvalid();
            }
            return parsed;
        } catch (JacksonException e) {
            log.warn("Importer assist answer is not JSON");
            throw AssistException.answerInvalid();
        }
    }

    /** {@code mode} ({@code LIVE|DEMO|OFF}) or the importer's provider name; unknown or missing → {@code OFF}. */
    static AssistMode mode(JsonNode body) {
        String value = text(body, "mode");
        if (value.isEmpty()) {
            value = text(body, "provider");
        }
        return switch (value.toUpperCase(Locale.ROOT)) {
            case "LIVE", "ANTHROPIC", "FAKE" -> AssistMode.LIVE;
            case "DEMO" -> AssistMode.DEMO;
            default -> AssistMode.OFF;
        };
    }

    private static String text(JsonNode node, String field) {
        JsonNode value = node == null ? null : node.get(field);
        return value == null || !value.isString() ? "" : value.stringValue();
    }
}
