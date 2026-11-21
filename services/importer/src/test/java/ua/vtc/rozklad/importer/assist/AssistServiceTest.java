package ua.vtc.rozklad.importer.assist;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.math.BigDecimal;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import ua.vtc.rozklad.importer.ai.AiBudgetExceededException;
import ua.vtc.rozklad.importer.ai.AiCallInfo;
import ua.vtc.rozklad.importer.ai.AiExtractionPort;
import ua.vtc.rozklad.importer.ai.AiExtractionService;
import ua.vtc.rozklad.importer.ai.AiPurpose;
import ua.vtc.rozklad.importer.ai.AiResponse;
import ua.vtc.rozklad.importer.ai.AiUnavailableException;
import ua.vtc.rozklad.importer.ai.AiUsageService;
import ua.vtc.rozklad.importer.ai.DemoAiAdapter;
import ua.vtc.rozklad.importer.ai.DisabledAiAdapter;
import ua.vtc.rozklad.importer.ai.FakeAiAdapter;
import ua.vtc.rozklad.importer.ai.purpose.AssistPurposeSpecs;
import ua.vtc.rozklad.importer.ai.purpose.AssistPurposeSpecsTestAccess;
import ua.vtc.rozklad.importer.assist.AssistDtos.AssistRequest;
import ua.vtc.rozklad.importer.assist.AssistDtos.AssistResponse;
import ua.vtc.rozklad.importer.assist.AssistDtos.Guard;
import ua.vtc.rozklad.importer.config.AiProperties;

/** Order of the checks and the error mapping of the assist API, without Spring. */
class AssistServiceTest {

    private static final JsonMapper JSON = JsonMapper.builder().build();
    private static final Guard GUARD = new Guard("salt", List.of(), List.of("[S1]", "[PERSON]"));

    private final AiUsageService usage = mock(AiUsageService.class);
    private final AssistPurposeSpecs specs = AssistPurposeSpecsTestAccess.registry();

    AssistServiceTest() {
        when(usage.record(any(), any(), any(), any(AiResponse.class), any(), any()))
                .thenAnswer(call -> new AiCallInfo(call.getArgument(2), call.<AiResponse>getArgument(3).inputTokens(),
                        call.<AiResponse>getArgument(3).outputTokens(), new BigDecimal("0.000035")));
    }

    @Test
    void theInputGoesInsideTagsWithThePurposesSchemaAndTheAnswerComesBack() {
        FakeAiAdapter fake = new FakeAiAdapter();
        AssistService service = service(fake);

        AssistResponse answer = service.answer("TEXT_DRAFT", request("{\"context\":\"[S1] пропустив 12 годин\"}"));

        assertThat(answer.purpose()).isEqualTo("TEXT_DRAFT");
        assertThat(answer.mode()).isEqualTo("LIVE");
        assertThat(answer.provider()).isEqualTo("fake");
        assertThat(answer.output().get("draft").stringValue()).isEqualTo("Тестова чернетка для [S1].");
        assertThat(answer.inputTokens()).isEqualTo(FakeAiAdapter.FILE_INPUT_TOKENS);
        assertThat(answer.costUsd()).isEqualByComparingTo("0.000035");
        var request = fake.requests().getFirst();
        // D-F4: стабільний системний промпт (правила й завдання), у повідомленні користувача — лише вхідні дані
        assertThat(request.instruction()).isEqualTo("<input>\n{\"context\":\"[S1] пропустив 12 годин\"}\n</input>");
        assertThat(request.system()).contains("pseudonymised").contains("Task: draft a short text");
        assertThat(request.schema()).containsKey("properties");
    }

    @Test
    void anUnknownOrImportPurposeIs404() {
        AssistService service = service(new FakeAiAdapter());

        assertThatThrownBy(() -> service.answer("NOPE", request("{}")))
                .isInstanceOfSatisfying(AssistException.class, e -> assertThat(e.code()).isEqualTo("AI_PURPOSE_UNKNOWN"));
        assertThatThrownBy(() -> service.answer("ORDER_DOCUMENT", request("{}")))
                .isInstanceOfSatisfying(AssistException.class, e -> assertThat(e.status().value()).isEqualTo(404));
    }

    @Test
    void aRejectedPayloadNeverReachesTheProviderNorTheBudget() {
        FakeAiAdapter fake = new FakeAiAdapter();
        AssistService service = service(fake);

        assertThatThrownBy(() -> service.answer("TEXT_DRAFT", request("{\"context\":\"Гнатюк М. Т., тел. 0671234567\"}")))
                .isInstanceOfSatisfying(AssistException.class, e -> {
                    assertThat(e.status().value()).isEqualTo(422);
                    assertThat(e.code()).isEqualTo("AI_PAYLOAD_REJECTED");
                    assertThat(e.reasons()).containsExactly("PHONE", "DIGITS", "INITIALS");
                    assertThat(e.getMessage()).doesNotContain("Гнатюк");
                });
        assertThat(fake.requests()).isEmpty();
        verify(usage, never()).callsToday(any());
        verify(usage, never()).record(any(), any(), any(), any(AiResponse.class), any(), any());
    }

    @Test
    void anOversizedInputIsRejected() {
        String big = "{\"text\":\"" + "а ".repeat(AssistService.MAX_INPUT_CHARS / 2 + 1) + "\"}";

        assertThatThrownBy(() -> service(new FakeAiAdapter()).answer("TEXT_DRAFT", request(big)))
                .isInstanceOfSatisfying(AssistException.class, e -> assertThat(e.reasons()).containsExactly("TOO_LARGE"));
    }

    @Test
    void withoutAProviderTheAnswerIsDisabled() {
        AssistService service = service(new DisabledAiAdapter());

        assertThat(service.status().mode()).isEqualTo("OFF");
        assertThat(service.status().provider()).isEqualTo("disabled");
        assertThatThrownBy(() -> service.answer("TEXT_DRAFT", request("{}")))
                .isInstanceOfSatisfying(AssistException.class, e -> {
                    assertThat(e.status().value()).isEqualTo(503);
                    assertThat(e.code()).isEqualTo("AI_DISABLED");
                    assertThat(e.typeSlug()).isEqualTo("ai-disabled");
                });
    }

    @Test
    void theDailyCapAndTheMoneyBudgetAre429() {
        FakeAiAdapter fake = new FakeAiAdapter();
        AssistService service = service(fake);
        when(usage.callsToday(AiPurpose.PED_COUNCIL_NARRATIVE)).thenReturn(30L);

        assertThatThrownBy(() -> service.answer("PED_COUNCIL_NARRATIVE", request("{}")))
                .isInstanceOfSatisfying(AssistException.class, e -> {
                    assertThat(e.status().value()).isEqualTo(429);
                    assertThat(e.code()).isEqualTo("AI_BUDGET_EXCEEDED");
                    assertThat(e.getMessage()).contains("30");
                });

        doThrow(new AiBudgetExceededException(new BigDecimal("2.5"), new BigDecimal("2"))).when(usage).ensureWithinBudget();
        assertThatThrownBy(() -> service.answer("TEXT_DRAFT", request("{}")))
                .isInstanceOfSatisfying(AssistException.class, e -> assertThat(e.code()).isEqualTo("AI_BUDGET_EXCEEDED"));
        assertThat(fake.requests()).isEmpty();
    }

    @Test
    void providerFailuresMapToUnavailableAndInvalidAnswers() {
        FakeAiAdapter fake = new FakeAiAdapter();
        AssistService service = service(fake);
        fake.reply(AiPurpose.TEXT_DRAFT, new AiResponse("", "m", 10, 0, AiResponse.Stop.REFUSED));
        fake.reply(AiPurpose.TEXT_DRAFT, "{\"draft\":1,\"alternatives\":[]}", 10, 10);

        assertThatThrownBy(() -> service.answer("TEXT_DRAFT", request("{}")))
                .isInstanceOfSatisfying(AssistException.class, e -> assertThat(e.code()).isEqualTo("AI_ANSWER_INVALID"));
        assertThatThrownBy(() -> service.answer("TEXT_DRAFT", request("{}")))
                .isInstanceOfSatisfying(AssistException.class, e -> assertThat(e.status().value()).isEqualTo(502));

        AiExtractionPort down = mock(AiExtractionPort.class);
        when(down.available(any())).thenReturn(true);
        when(down.provider()).thenReturn(ua.vtc.rozklad.importer.ai.AiProvider.ANTHROPIC);
        when(down.complete(any())).thenThrow(new AiUnavailableException("Сервіс ШІ недоступний."));
        assertThatThrownBy(() -> service(down).answer("TEXT_DRAFT", request("{}")))
                .isInstanceOfSatisfying(AssistException.class, e -> {
                    assertThat(e.status().value()).isEqualTo(503);
                    assertThat(e.code()).isEqualTo("AI_UNAVAILABLE");
                });
    }

    @Test
    void theDemoAnswersEveryPurposeWithALabelledSample() {
        AssistService service = service(new DemoAiAdapter());

        assertThat(service.status().mode()).isEqualTo("DEMO");
        for (AiPurpose purpose : AiPurpose.values()) {
            if (!purpose.assist()) {
                continue;
            }
            AssistResponse answer = service.answer(purpose.name(), request("{\"text\":\"[S1]\"}"));
            assertThat(answer.mode()).as("%s", purpose).isEqualTo("DEMO");
            assertThat(answer.provider()).isEqualTo("demo");
            assertThat(answer.output().toString()).contains("Демо-ШІ");
        }
    }

    private AssistService service(AiExtractionPort port) {
        AiProperties properties = new AiProperties("", "fake", null, "claude-haiku-5-5", "claude-sonnet-5-5",
                new BigDecimal("2.00"), Duration.ofSeconds(10), 0, "low", "medium", 16000, Map.of(),
                new AiProperties.ModelPrice(BigDecimal.ONE, BigDecimal.ONE, null, null, null), null, false);
        return new AssistService(new AiExtractionService(port, usage, properties, JSON), usage, specs, JSON);
    }

    private static AssistRequest request(String input) {
        JsonNode node = JSON.readTree(input);
        return new AssistRequest(node, GUARD);
    }
}
