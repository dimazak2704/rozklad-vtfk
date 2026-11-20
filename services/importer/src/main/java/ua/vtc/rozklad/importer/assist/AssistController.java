package ua.vtc.rozklad.importer.assist;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import java.net.URI;
import org.slf4j.MDC;
import org.springframework.http.ProblemDetail;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;
import ua.vtc.rozklad.importer.assist.AssistDtos.AssistRequest;
import ua.vtc.rozklad.importer.assist.AssistDtos.AssistResponse;
import ua.vtc.rozklad.importer.assist.AssistDtos.AssistStatus;
import ua.vtc.rozklad.importer.web.RequestIdFilter;

/**
 * AI help for core (ROADMAP §5.7): role SERVICE_CORE only ({@code SecurityConfig}), hidden from outside by the
 * gateway and Caddy. Core masks personal data first; this API checks the payload again and answers with JSON that
 * fits the purpose's schema.
 * <pre>
 * POST /api/import/ai/assist/{PURPOSE} {input, guard:{salt, hashes[], allowlist[]}}
 *   200 {purpose, output, mode: LIVE|DEMO, provider, model, inputTokens, outputTokens, costUsd}
 *   404 AI_PURPOSE_UNKNOWN · 422 AI_PAYLOAD_REJECTED {reasons[]} · 429 AI_BUDGET_EXCEEDED
 *   502 AI_ANSWER_INVALID · 503 AI_DISABLED | AI_UNAVAILABLE · 400 malformed request
 * GET /api/import/ai/assist/status → {mode: LIVE|DEMO|OFF, provider: anthropic|demo|fake|disabled}
 * </pre>
 */
@RestController
@Tag(name = "ШІ", description = "Допомога ШІ для core (знеособлені дані)")
public class AssistController {

    private static final String TYPE_PREFIX = "urn:rozklad:problem:";

    private final AssistService assist;

    public AssistController(AssistService assist) {
        this.assist = assist;
    }

    @Operation(summary = "Режим постачальника ШІ: LIVE, DEMO чи OFF")
    @GetMapping("/api/import/ai/assist/status")
    public AssistStatus status() {
        return assist.status();
    }

    @Operation(summary = "Відповідь ШІ на знеособлений запит core для однієї цілі")
    @PostMapping("/api/import/ai/assist/{purpose}")
    public AssistResponse assist(@PathVariable String purpose, @Valid @RequestBody AssistRequest request) {
        return assist.answer(purpose, request);
    }

    @ExceptionHandler(AssistException.class)
    ResponseEntity<ProblemDetail> handle(AssistException ex, HttpServletRequest request) {
        ProblemDetail body = ProblemDetail.forStatusAndDetail(ex.status(), ex.getMessage());
        body.setType(URI.create(TYPE_PREFIX + ex.typeSlug()));
        body.setTitle(ex.title());
        body.setInstance(URI.create(request.getRequestURI()));
        body.setProperty("code", ex.code());
        if (!ex.reasons().isEmpty()) {
            body.setProperty("reasons", ex.reasons());
        }
        String requestId = MDC.get(RequestIdFilter.MDC_KEY);
        if (requestId != null) {
            body.setProperty("requestId", requestId);
        }
        return ResponseEntity.status(ex.status()).body(body);
    }
}
