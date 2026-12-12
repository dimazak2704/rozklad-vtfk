package ua.vtc.rozklad.importer.ai;

import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import ua.vtc.rozklad.importer.ai.AiExtractions.AbsenceExtraction;
import ua.vtc.rozklad.importer.ai.AiExtractions.CurriculumExtraction;
import ua.vtc.rozklad.importer.ai.AiExtractions.OrderExtraction;
import ua.vtc.rozklad.importer.ai.AiExtractions.ProgramHoursExtraction;
import ua.vtc.rozklad.importer.config.AiProperties;

/**
 * Typed AI extractions used by the import handlers and the absence parser, and the generic
 * {@link #complete(AiCall, Class)} of the assist purposes. Every call: checks that AI is available for the purpose
 * and the daily budget is not exhausted, checks and fits the documents ({@link AiDocumentPreparer}: a damaged file
 * fails before the paid call), picks the model (vision for scans, text otherwise), sends the JSON schema, records
 * usage with the provider (also for refusals, cut-offs and invalid JSON — those tokens are billed) and parses the
 * answer.
 */
@Service
public class AiExtractionService {

    static final long TOKENS_PER_DOCUMENT = 3_000;

    private static final Logger log = LoggerFactory.getLogger(AiExtractionService.class);

    private final AiExtractionPort port;
    private final AiUsageService usage;
    private final AiProperties properties;
    private final JsonMapper jsonMapper;

    public AiExtractionService(AiExtractionPort port, AiUsageService usage, AiProperties properties, JsonMapper jsonMapper) {
        this.port = port;
        this.usage = usage;
        this.properties = properties;
        this.jsonMapper = jsonMapper;
    }

    /** Whether document and text extraction can run (an API key or the fake; the demo answers assist calls only). */
    public boolean available() {
        return port.available();
    }

    /** Whether a call of this purpose can run now (the demo provider answers the assist purposes). */
    public boolean available(AiPurpose purpose) {
        return port.available(purpose);
    }

    public AiProvider provider() {
        return port.provider();
    }

    /**
     * Fails fast before accepting work that needs AI.
     *
     * @throws AiUnavailableException     when AI is not configured
     * @throws AiBudgetExceededException  when today's budget is spent
     */
    public void ensureCanCall() {
        if (!port.available()) {
            throw new AiUnavailableException(DisabledAiAdapter.MESSAGE);
        }
        usage.ensureWithinBudget();
    }

    /**
     * Fails fast before a call of this purpose; demo answers are free, so the money budget does not stop them.
     *
     * @throws AiUnavailableException     when no provider answers this purpose
     * @throws AiBudgetExceededException  when today's budget is spent
     */
    public void ensureCanCall(AiPurpose purpose) {
        if (!port.available(purpose)) {
            throw new AiUnavailableException(DisabledAiAdapter.MESSAGE);
        }
        if (port.provider() != AiProvider.DEMO) {
            usage.ensureWithinBudget();
        }
    }

    public AiResult<OrderExtraction> extractOrder(List<AiDocument> pages, UUID jobId) {
        return call(AiPurpose.ORDER_DOCUMENT, pages, AiPrompts.ORDER, AiSchemas.order(), OrderExtraction.class, jobId);
    }

    /** From a scan/photo ({@code pages}) or from a table converted to text ({@code tableText}). */
    public AiResult<CurriculumExtraction> extractCurriculum(List<AiDocument> pages, String tableText, int semester,
                                                            UUID jobId) {
        AiPurpose purpose = AiPurpose.CURRICULUM;
        return call(purpose, pages, AiPrompts.curriculum(semester, tableText), AiSchemas.curriculum(),
                CurriculumExtraction.class, jobId);
    }

    public AiResult<ProgramHoursExtraction> extractProgramHours(String documentText, UUID jobId) {
        return call(AiPurpose.PROGRAM_HOURS, List.of(), AiPrompts.programHours(documentText), AiSchemas.programHours(),
                ProgramHoursExtraction.class, jobId);
    }

    public AiResult<AbsenceExtraction> parseAbsence(String text, LocalDate today) {
        return call(AiPurpose.ABSENCE_TEXT, List.of(), AiPrompts.absence(text, today), AiSchemas.absence(),
                AbsenceExtraction.class, null);
    }

    /**
     * A text call with the text model, effort and token cap of the configuration; the answer is checked against the
     * schema before it is read as {@code type} ({@link JsonNode} keeps it as a tree).
     */
    public <T> AiResult<T> complete(AiPurpose purpose, String instruction, Map<String, Object> schema, Class<T> type) {
        return complete(AiCall.of(purpose, instruction, schema), type);
    }

    /**
     * A text call with its own system prompt, model, effort and token cap. Each setting comes from the first source
     * that has it: {@code app.ai.purposes.<PURPOSE>} (D-F4, chosen by the eval), the call (the purpose's spec), then
     * {@code app.ai.model-text}, {@code effort-text} and {@code max-tokens}.
     */
    public <T> AiResult<T> complete(AiCall call, Class<T> type) {
        ensureCanCall(call.purpose());
        Optional<AiProperties.PurposeSettings> configured = properties.purpose(call.purpose());
        String model = first(configured.map(AiProperties.PurposeSettings::model).orElse(null), call.model(),
                properties.modelText());
        String effort = first(configured.map(AiProperties.PurposeSettings::effort).orElse(null), call.effort(),
                properties.effortText());
        long maxTokens = configured.map(AiProperties.PurposeSettings::maxTokens)
                .or(() -> Optional.ofNullable(call.maxTokens()))
                .orElse(properties.maxTokens());
        String system = call.system() == null || call.system().isBlank() ? AiPrompts.SYSTEM : call.system();
        AiRequest request = new AiRequest(call.purpose(), model, system, List.of(), call.instruction(), call.schema(),
                maxTokens, effort, properties.serverFallback(model));
        return send(request, model, type, null, true);
    }

    private static String first(String... values) {
        for (String value : values) {
            if (value != null && !value.isBlank()) {
                return value;
            }
        }
        throw new IllegalStateException("No AI model setting configured");
    }

    private <T> AiResult<T> call(AiPurpose purpose, List<AiDocument> documents, String instruction,
                                 Map<String, Object> schema, Class<T> type, UUID jobId) {
        ensureCanCall(purpose);
        boolean vision = purpose.vision() && !documents.isEmpty();
        Optional<AiProperties.PurposeSettings> configured = properties.purpose(purpose);
        String model = first(configured.map(AiProperties.PurposeSettings::model).orElse(null),
                vision ? properties.modelVision() : properties.modelText());
        String effort = first(configured.map(AiProperties.PurposeSettings::effort).orElse(null),
                vision ? properties.effortVision() : properties.effortText());
        long maxTokens = configured.map(AiProperties.PurposeSettings::maxTokens).orElse(properties.maxTokens());
        List<AiDocument> prepared = documents.stream().map(AiDocumentPreparer::prepare).toList();
        AiRequest request = new AiRequest(purpose, model, AiPrompts.SYSTEM, prepared, instruction, schema,
                maxTokens, effort, properties.serverFallback(model));
        return send(request, model, type, jobId, false);
    }

    private <T> AiResult<T> send(AiRequest request, String model, Class<T> type, UUID jobId, boolean checkSchema) {
        AiPurpose purpose = request.purpose();
        AiProvider provider = port.provider();
        AiResponse response;
        try {
            response = port.complete(request);
        } catch (AiCallLostException lost) {
            // відповіді немає, але модель могла відпрацювати до кінця: у бюджет — увесь max_tokens
            usage.recordLost(purpose, provider, model,
                    lostInputEstimate(request.documents(), request.instruction(), request.system()),
                    request.maxTokens(), jobId);
            throw lost;
        }
        String answeredBy = response.model() == null || response.model().isBlank() ? model : response.model();
        switch (response.stop()) {
            case REFUSED -> {
                record(purpose, provider, answeredBy, response, AiUsageRecord.Outcome.REFUSED, jobId);
                throw new AiExtractionException("Модель відмовилася обробити цей документ. Внесіть дані вручну.");
            }
            case TRUNCATED -> {
                record(purpose, provider, answeredBy, response, AiUsageRecord.Outcome.TRUNCATED, jobId);
                throw new AiExtractionException("Відповідь моделі обрізано через ліміт токенів — документ завеликий "
                        + "для одного запиту. Розділіть його на частини.");
            }
            case UNEXPECTED -> {
                record(purpose, provider, answeredBy, response, AiUsageRecord.Outcome.INVALID, jobId);
                log.warn("AI {} stopped without an answer to read", purpose);
                throw new AiExtractionException("Модель не завершила відповідь. Спробуйте ще раз.");
            }
            case COMPLETE -> {
                // далі розбір JSON
            }
        }
        T value;
        try {
            JsonNode tree = jsonMapper.readTree(response.text());
            if (checkSchema) {
                List<String> violations = JsonSchemaCheck.violations(tree, request.schema());
                if (!violations.isEmpty()) {
                    record(purpose, provider, answeredBy, response, AiUsageRecord.Outcome.INVALID, jobId);
                    log.warn("AI {} answer does not fit its schema: {}", purpose, violations);
                    throw new AiExtractionException("Модель повернула відповідь у неочікуваному форматі.");
                }
            }
            value = type == JsonNode.class ? type.cast(tree) : jsonMapper.treeToValue(tree, type);
        } catch (JacksonException e) {
            record(purpose, provider, answeredBy, response, AiUsageRecord.Outcome.INVALID, jobId);
            log.warn("AI {} answer is not valid {}: {}", purpose, type.getSimpleName(), e.getOriginalMessage());
            throw new AiExtractionException("Модель повернула відповідь у неочікуваному форматі.", e);
        }
        AiCallInfo call = record(purpose, provider, answeredBy, response, AiUsageRecord.Outcome.SUCCESS, jobId);
        log.info("AI {} via {} ({}): {} in / {} out tokens, ${}", purpose, answeredBy, provider.id(),
                call.inputTokens(), call.outputTokens(), call.costUsd());
        return new AiResult<>(value, call);
    }

    private AiCallInfo record(AiPurpose purpose, AiProvider provider, String model, AiResponse response,
                              AiUsageRecord.Outcome outcome, UUID jobId) {
        return usage.record(purpose, provider, model, response, outcome, jobId);
    }

    /**
     * Input tokens of a call that got no answer: about four characters of the instruction per token and
     * {@value #TOKENS_PER_DOCUMENT} per image or PDF (a page of a scan is 1–3 thousand). A rough estimate: the
     * output, {@code max_tokens}, is most of the price.
     */
    static long lostInputEstimate(List<AiDocument> documents, String instruction, String system) {
        return documents.size() * TOKENS_PER_DOCUMENT + (instruction == null ? 0 : instruction.length() / 4)
                + (system == null ? 0 : system.length() / 4);
    }
}
