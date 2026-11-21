package ua.vtc.rozklad.importer.ai.eval;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.math.BigDecimal;
import java.time.Duration;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.stream.IntStream;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.MethodSource;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import ua.vtc.rozklad.importer.ai.AiCallInfo;
import ua.vtc.rozklad.importer.ai.AiExtractionService;
import ua.vtc.rozklad.importer.ai.AiPurpose;
import ua.vtc.rozklad.importer.ai.AiRequest;
import ua.vtc.rozklad.importer.ai.AiUsageService;
import ua.vtc.rozklad.importer.ai.FakeAiAdapter;
import ua.vtc.rozklad.importer.ai.JsonSchemaCheck;
import ua.vtc.rozklad.importer.ai.purpose.AssistPurposeSpec;
import ua.vtc.rozklad.importer.ai.purpose.AssistPurposeSpecsTestAccess;
import ua.vtc.rozklad.importer.assist.AssistDtos.AssistRequest;
import ua.vtc.rozklad.importer.assist.AssistDtos.AssistResponse;
import ua.vtc.rozklad.importer.assist.AssistDtos.Guard;
import ua.vtc.rozklad.importer.assist.AssistPayloadGuard;
import ua.vtc.rozklad.importer.assist.AssistService;
import ua.vtc.rozklad.importer.config.AiProperties;

/**
 * The eval set itself, against the fake provider (CI): every purpose has enough cases, every input is masked as core
 * would send it (the importer's payload guard accepts it), every reference answer fits the purpose's schema and
 * passes its own checks, an empty answer fails them (the checks really check), and a case runs end to end through
 * {@link AssistService} with the production prompt: the stable system prompt, the input alone in the user message.
 */
class AiEvalSetTest {

    private static final JsonMapper JSON = JsonMapper.builder().build();
    static final List<String> ALLOWLIST = allowlist();

    static List<AiPurpose> purposes() {
        return EvalSuite.purposes();
    }

    @ParameterizedTest
    @MethodSource("purposes")
    void everyPurposeHasEnoughDistinctCases(AiPurpose purpose) {
        List<EvalSuite.EvalCase> cases = EvalSuite.cases(purpose);

        assertThat(cases).hasSizeGreaterThanOrEqualTo(5);
        Set<String> ids = new HashSet<>();
        cases.forEach(c -> assertThat(ids.add(c.id())).as("unique id %s", c.id()).isTrue());
    }

    @ParameterizedTest
    @MethodSource("purposes")
    void inputsAreMaskedAsCoreSendsThem(AiPurpose purpose) {
        AssistPayloadGuard guard = new AssistPayloadGuard("eval", List.of(), ALLOWLIST);
        for (EvalSuite.EvalCase c : EvalSuite.cases(purpose)) {
            assertThat(guard.check(c.input())).as("%s/%s", purpose, c.id()).isEmpty();
        }
    }

    @ParameterizedTest
    @MethodSource("purposes")
    void referenceAnswersFitTheSchemaAndPassTheirChecks(AiPurpose purpose) {
        AssistPurposeSpec spec = spec(purpose);
        for (EvalSuite.EvalCase c : EvalSuite.cases(purpose)) {
            assertThat(JsonSchemaCheck.violations(c.reference(), spec.schema())).as("%s/%s schema", purpose, c.id())
                    .isEmpty();
            assertThat(c.grade(c.reference())).as("%s/%s checks", purpose, c.id()).isEmpty();
            assertThat(c.grade(JSON.readTree("{}"))).as("%s/%s: an empty answer must fail", purpose, c.id())
                    .isNotEmpty();
        }
    }

    @ParameterizedTest
    @MethodSource("purposes")
    void aCaseRunsThroughTheAssistServiceWithTheProductionPrompt(AiPurpose purpose) {
        EvalSuite.EvalCase c = EvalSuite.cases(purpose).getFirst();
        FakeAiAdapter fake = new FakeAiAdapter().reply(purpose, c.reference().toString(), 900, 120);
        AiUsageService usage = mock(AiUsageService.class);
        when(usage.record(any(), any(), any(), any(ua.vtc.rozklad.importer.ai.AiResponse.class), any(), any()))
                .thenAnswer(call -> new AiCallInfo(call.getArgument(2), 900, 120, new BigDecimal("0.001000")));
        AiProperties properties = new AiProperties("", "fake", null, "claude-haiku-5-5", "claude-sonnet-5-5",
                new BigDecimal("5.00"), Duration.ofSeconds(10), 0, "low", "medium", 16000, Map.of(),
                new AiProperties.ModelPrice(BigDecimal.ONE, BigDecimal.ONE, null, null, null), null, false,
                Map.of(purpose, new AiProperties.PurposeSettings("claude-sonnet-5-5", "medium", null)), null);
        AssistService service = new AssistService(new AiExtractionService(fake, usage, properties, JSON), usage,
                AssistPurposeSpecsTestAccess.registry(), JSON);

        AssistResponse answer = service.answer(purpose.name(),
                new AssistRequest(c.input(), new Guard("eval", List.of(), ALLOWLIST)));

        assertThat(c.grade(answer.output())).isEmpty();
        AiRequest sent = fake.requests().getFirst();
        assertThat(sent.system()).isEqualTo(spec(purpose).system()).contains("<input>").contains("Task:");
        assertThat(sent.instruction()).isEqualTo("<input>\n" + JSON.writeValueAsString(c.input()) + "\n</input>");
        assertThat(sent.model()).isEqualTo("claude-sonnet-5-5");
        assertThat(sent.effort()).isEqualTo("medium");
        assertThat(sent.serverFallback()).as("Sonnet 5.5 gets the server-side refusal fallback").isTrue();
    }

    static AssistPurposeSpec spec(AiPurpose purpose) {
        return AssistPurposeSpecsTestAccess.registry().find(purpose).orElseThrow();
    }

    private static List<String> allowlist() {
        List<String> tokens = new ArrayList<>(List.of("[PERSON]", "[NAME]", "[INITIALS]", "[EMAIL]", "[PHONE]",
                "[NUMBER]", "[RECORD_BOOK]"));
        IntStream.rangeClosed(1, 40).forEach(i -> tokens.add("[S" + i + "]"));
        return List.copyOf(tokens);
    }

    static JsonNode tree(String json) {
        return JSON.readTree(json);
    }
}
