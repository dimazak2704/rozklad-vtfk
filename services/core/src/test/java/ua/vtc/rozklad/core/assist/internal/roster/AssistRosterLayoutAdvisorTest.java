package ua.vtc.rozklad.core.assist.internal.roster;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.mockito.Mockito;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import ua.vtc.rozklad.core.assist.AssistAnswer;
import ua.vtc.rozklad.core.assist.AssistException;
import ua.vtc.rozklad.core.assist.AssistFacade;
import ua.vtc.rozklad.core.assist.AssistMode;
import ua.vtc.rozklad.core.assist.AssistPurpose;
import ua.vtc.rozklad.core.assist.AssistRequest;
import ua.vtc.rozklad.core.contingent.RosterLayoutAdvisor;
import ua.vtc.rozklad.core.contingent.RosterLayoutAdvisor.AdviceFailedException;
import ua.vtc.rozklad.core.contingent.RosterLayoutAdvisor.NameOrder;
import ua.vtc.rozklad.core.contingent.RosterLayoutAdvisor.Role;

/** The SPI over the assist facade: the request shape, the answer check and the failures as advice errors. */
class AssistRosterLayoutAdvisorTest {

    private static final JsonMapper JSON = JsonMapper.builder().build();
    private static final UUID GROUP = UUID.fromString("00000000-0000-0000-0000-000000004101");
    private static final LocalDate ON = LocalDate.of(2026, 9, 1);

    private final AssistFacade assist = mock(AssistFacade.class);
    private final AssistRosterLayoutAdvisor advisor = new AssistRosterLayoutAdvisor(assist, JSON);

    @Test
    void modeFollowsThePurpose() {
        when(assist.mode(AssistPurpose.STUDENT_LIST_LAYOUT)).thenReturn(AssistMode.DEMO);
        assertThat(advisor.mode()).isEqualTo(RosterLayoutAdvisor.Mode.DEMO);
        when(assist.mode(AssistPurpose.STUDENT_LIST_LAYOUT)).thenReturn(AssistMode.OFF);
        assertThat(advisor.mode()).isEqualTo(RosterLayoutAdvisor.Mode.OFF);
    }

    @Test
    void sendsTheMaskedSheetsWithTheTargetGroupsAsScopeAndReadsTheAnswer() {
        JsonNode output = JSON.readTree("""
                {"sheet":"Список","headerRow":2,"firstDataRow":3,"lastDataRow":null,
                 "columns":[{"index":0,"role":"ROW_NUMBER"},{"index":1,"role":"full_name"}],
                 "nameOrder":"LAST_FIRST_MIDDLE","confidence":0.92,
                 "warnings":["Два аркуші схожі на список", " ", "%s"]}
                """.formatted("д".repeat(400)));
        when(assist.ask(any())).thenReturn(new AssistAnswer(null, AssistPurpose.STUDENT_LIST_LAYOUT, AssistMode.LIVE,
                output, output, Map.of()));

        RosterLayoutAdvisor.Advice advice = advisor.advise(new RosterLayoutAdvisor.Request(List.of(
                new RosterLayoutAdvisor.MaskedSheet("Список", List.of(List.of("№", "ПІБ"), List.of("1", "[S1]")))),
                Set.of(GROUP), ON));

        ArgumentCaptor<AssistRequest> sent = ArgumentCaptor.forClass(AssistRequest.class);
        Mockito.verify(assist).ask(sent.capture());
        assertThat(sent.getValue().purpose()).isEqualTo(AssistPurpose.STUDENT_LIST_LAYOUT);
        assertThat(sent.getValue().scope().groupIds()).containsExactly(GROUP);
        assertThat(sent.getValue().input().toString())
                .isEqualTo("{\"sheets\":[{\"name\":\"Список\",\"rows\":[[\"№\",\"ПІБ\"],[\"1\",\"[S1]\"]]}]}");
        assertThat(advice.demo()).isFalse();
        assertThat(advice.sheet()).isEqualTo("Список");
        assertThat(advice.headerRow()).isEqualTo(2);
        assertThat(advice.firstDataRow()).isEqualTo(3);
        assertThat(advice.lastDataRow()).isNull();
        assertThat(advice.columns()).containsExactly(new RosterLayoutAdvisor.Column(0, Role.ROW_NUMBER),
                new RosterLayoutAdvisor.Column(1, Role.FULL_NAME));
        assertThat(advice.nameOrder()).isEqualTo(NameOrder.LAST_FIRST_MIDDLE);
        assertThat(advice.confidence()).isEqualTo(0.92);
        assertThat(advice.warnings()).hasSize(2);
        assertThat(advice.warnings().get(1)).hasSize(300);
    }

    @Test
    void aDemoAnswerIsMarked() {
        JsonNode output = JSON.readTree("""
                {"sheet":null,"headerRow":null,"firstDataRow":1,"lastDataRow":null,"columns":[],
                 "nameOrder":"UNKNOWN","confidence":0.5,"warnings":[]}""");
        when(assist.ask(any())).thenReturn(new AssistAnswer(null, AssistPurpose.STUDENT_LIST_LAYOUT, AssistMode.DEMO,
                output, output, Map.of()));

        assertThat(advisor.advise(request()).demo()).isTrue();
    }

    @Test
    void assistFailuresBecomeAdviceFailuresWithTheirRetryHint() {
        when(assist.ask(any())).thenThrow(AssistException.timedOut(null));
        assertThatThrownBy(() -> advisor.advise(request()))
                .isInstanceOfSatisfying(AdviceFailedException.class, e -> {
                    assertThat(e.code()).isEqualTo(AssistException.AI_UNAVAILABLE);
                    assertThat(e.retryable()).isTrue();
                    assertThat(e.getMessage()).contains("Спробуйте ще раз");
                });

        Mockito.reset(assist);
        when(assist.ask(any())).thenThrow(AssistException.payloadRejected());
        assertThatThrownBy(() -> advisor.advise(request()))
                .isInstanceOfSatisfying(AdviceFailedException.class, e -> {
                    assertThat(e.code()).isEqualTo(AssistException.AI_PAYLOAD_REJECTED);
                    assertThat(e.retryable()).isFalse();
                });
    }

    @Test
    void aMalformedAnswerIsAnInvalidAnswer() {
        for (String body : List.of("[]", "{\"columns\":{}}", "{\"columns\":[{\"index\":-1,\"role\":\"IGNORE\"}],"
                + "\"firstDataRow\":1}", "{\"columns\":[{\"index\":0,\"role\":\"TEACHER\"}],\"firstDataRow\":1}",
                "{\"columns\":[],\"firstDataRow\":1.5}", "{\"columns\":[]}")) {
            JsonNode output = JSON.readTree(body);
            when(assist.ask(any())).thenReturn(new AssistAnswer(null, AssistPurpose.STUDENT_LIST_LAYOUT,
                    AssistMode.LIVE, output, output, Map.of()));

            assertThatThrownBy(() -> advisor.advise(request())).as(body)
                    .isInstanceOfSatisfying(AdviceFailedException.class, e -> {
                        assertThat(e.code()).isEqualTo(AssistException.AI_ANSWER_INVALID);
                        assertThat(e.retryable()).isTrue();
                    });
        }
    }

    private static RosterLayoutAdvisor.Request request() {
        return new RosterLayoutAdvisor.Request(List.of(new RosterLayoutAdvisor.MaskedSheet("Аркуш1",
                List.of(List.of("[S1]")))), Set.of(), ON);
    }
}
