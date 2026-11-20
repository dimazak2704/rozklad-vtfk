package ua.vtc.rozklad.importer.assist;

import java.util.List;
import java.util.Locale;
import java.util.Set;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import ua.vtc.rozklad.importer.ai.AiBudgetExceededException;
import ua.vtc.rozklad.importer.ai.AiCall;
import ua.vtc.rozklad.importer.ai.AiExtractionException;
import ua.vtc.rozklad.importer.ai.AiExtractionService;
import ua.vtc.rozklad.importer.ai.AiProvider;
import ua.vtc.rozklad.importer.ai.AiPurpose;
import ua.vtc.rozklad.importer.ai.AiResult;
import ua.vtc.rozklad.importer.ai.AiUnavailableException;
import ua.vtc.rozklad.importer.ai.AiUsageService;
import ua.vtc.rozklad.importer.ai.purpose.AssistPurposeSpec;
import ua.vtc.rozklad.importer.ai.purpose.AssistPurposeSpecs;
import ua.vtc.rozklad.importer.assist.AssistDtos.AssistRequest;
import ua.vtc.rozklad.importer.assist.AssistDtos.AssistResponse;
import ua.vtc.rozklad.importer.assist.AssistDtos.AssistStatus;

/**
 * Answers core's masked assist requests (ROADMAP §5.7). Order of checks, each before anything is paid: the purpose
 * exists → the payload passes {@link AssistPayloadGuard} (422) → a provider answers the purpose (503
 * {@code AI_DISABLED}) → the purpose's daily call cap and the money budget (429) → the call, whose answer must fit
 * the purpose's schema (502). Inputs and answers are never logged, only purposes, reasons and usage.
 */
@Service
public class AssistService {

    private static final Logger log = LoggerFactory.getLogger(AssistService.class);

    /** Serialized input above this is refused: core sends at most 100 000 characters of masked input. */
    static final int MAX_INPUT_CHARS = 200_000;
    static final String TOO_LARGE = "TOO_LARGE";

    private final AiExtractionService ai;
    private final AiUsageService usage;
    private final AssistPurposeSpecs specs;
    private final JsonMapper json;

    public AssistService(AiExtractionService ai, AiUsageService usage, AssistPurposeSpecs specs, JsonMapper json) {
        this.ai = ai;
        this.usage = usage;
        this.specs = specs;
        this.json = json;
    }

    public AssistStatus status() {
        AiProvider provider = ai.provider();
        return new AssistStatus(provider.mode(), provider.id());
    }

    public AssistResponse answer(String purposeName, AssistRequest request) {
        AssistPurposeSpec spec = spec(purposeName);
        AiPurpose purpose = spec.purpose();
        String input = json.writeValueAsString(request.input());
        if (input.length() > MAX_INPUT_CHARS) {
            log.warn("Assist {} rejected: input of {} characters", purpose, input.length());
            throw AssistException.rejected(List.of(TOO_LARGE));
        }
        AssistPayloadGuard guard = new AssistPayloadGuard(request.guard().salt(), request.guard().hashes(),
                request.guard().allowlist());
        Set<AssistPayloadGuard.Reason> reasons = guard.check(request.input());
        if (!reasons.isEmpty()) {
            log.warn("Assist {} rejected by the payload guard: {}", purpose, reasons);
            throw AssistException.rejected(reasons.stream().map(Enum::name).toList());
        }
        if (!ai.available(purpose)) {
            throw AssistException.disabled("Допомога ШІ вимкнена: не налаштовано ключ ANTHROPIC_API_KEY.");
        }
        long callsToday = usage.callsToday(purpose);
        if (callsToday >= spec.dailyCap()) {
            log.warn("Assist {} refused: daily cap {} reached", purpose, spec.dailyCap());
            throw AssistException.budget("Денний ліміт запитів до ШІ для цієї дії вичерпано (" + spec.dailyCap()
                    + "). Спробуйте завтра.");
        }
        AiResult<JsonNode> result;
        try {
            result = ai.complete(new AiCall(purpose, spec.system(), spec.instruction(input), spec.schema(),
                    spec.model(), spec.effort(), spec.maxTokens()), JsonNode.class);
        } catch (AiBudgetExceededException e) {
            throw AssistException.budget(e.getMessage());
        } catch (AiUnavailableException e) {
            throw AssistException.unavailable(e.getMessage());
        } catch (AiExtractionException e) {
            throw AssistException.answerInvalid(e.getMessage());
        }
        AiProvider provider = ai.provider();
        return new AssistResponse(purpose.name(), result.value(), provider.mode(), provider.id(),
                result.call().model(), result.call().inputTokens(), result.call().outputTokens(),
                result.call().costUsd());
    }

    private AssistPurposeSpec spec(String purposeName) {
        AiPurpose purpose;
        try {
            purpose = AiPurpose.valueOf(purposeName.toUpperCase(Locale.ROOT));
        } catch (IllegalArgumentException e) {
            throw AssistException.unknownPurpose();
        }
        return specs.find(purpose).orElseThrow(AssistException::unknownPurpose);
    }
}
