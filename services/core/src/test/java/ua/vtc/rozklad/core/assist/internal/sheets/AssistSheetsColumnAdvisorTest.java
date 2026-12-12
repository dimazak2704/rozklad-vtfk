package ua.vtc.rozklad.core.assist.internal.sheets;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.time.LocalDate;
import java.util.List;
import java.util.Map;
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
import ua.vtc.rozklad.core.journal.SheetsColumnAdvisor;

/** The SPI over the assist facade: the request shape the prompt expects, the answer check, failures. */
class AssistSheetsColumnAdvisorTest {

    private static final JsonMapper JSON = JsonMapper.builder().build();
    private static final UUID GROUP = UUID.fromString("00000000-0000-0000-0000-000000004101");
    private static final LocalDate FROM = LocalDate.of(2026, 9, 1);
    private static final LocalDate TO = LocalDate.of(2026, 12, 27);
    private static final SheetsColumnAdvisor.Request REQUEST = new SheetsColumnAdvisor.Request(
            List.of(new SheetsColumnAdvisor.ColumnSample(4, "Тема 3", 24, List.of("5", "н"))),
            List.of(new SheetsColumnAdvisor.Lesson(LocalDate.of(2026, 9, 10), 1)), GROUP, FROM, TO);

    private final AssistFacade assist = mock(AssistFacade.class);
    private final AssistSheetsColumnAdvisor advisor = new AssistSheetsColumnAdvisor(assist, JSON);

    @Test
    void modeFollowsThePurpose() {
        when(assist.mode(AssistPurpose.SHEETS_COLUMN_ALIGN)).thenReturn(AssistMode.LIVE);
        assertThat(advisor.mode()).isEqualTo(SheetsColumnAdvisor.Mode.LIVE);
        when(assist.mode(AssistPurpose.SHEETS_COLUMN_ALIGN)).thenReturn(AssistMode.OFF);
        assertThat(advisor.mode()).isEqualTo(SheetsColumnAdvisor.Mode.OFF);
    }

    @Test
    void sendsColumnsAndLessonsMaskedAgainstTheGroupAndReadsTheAnswer() {
        JsonNode output = JSON.readTree("""
                {"columns":[{"index":4,"kind":"lesson","date":"2026-09-10","pair":1,"confidence":1.4},
                            {"index":5,"kind":"IGNORE","date":null,"pair":null,"confidence":0.5}],
                 "warnings":["Стовпець 5 без дати", " "]}""");
        when(assist.ask(any())).thenReturn(new AssistAnswer(null, AssistPurpose.SHEETS_COLUMN_ALIGN, AssistMode.DEMO,
                output, output, Map.of()));

        SheetsColumnAdvisor.Advice advice = advisor.advise(REQUEST);

        ArgumentCaptor<AssistRequest> sent = ArgumentCaptor.forClass(AssistRequest.class);
        Mockito.verify(assist).ask(sent.capture());
        assertThat(sent.getValue().purpose()).isEqualTo(AssistPurpose.SHEETS_COLUMN_ALIGN);
        assertThat(sent.getValue().scope().groupIds()).containsExactly(GROUP);
        assertThat(sent.getValue().scope().from()).isEqualTo(FROM);
        assertThat(sent.getValue().scope().to()).isEqualTo(TO);
        assertThat(sent.getValue().input().toString()).isEqualTo(
                "{\"columns\":[{\"index\":4,\"header\":\"Тема 3\",\"filled\":24,\"values\":[\"5\",\"н\"]}],"
                        + "\"lessons\":[{\"date\":\"2026-09-10\",\"pair\":1}]}");
        assertThat(advice.demo()).isTrue();
        assertThat(advice.columns()).containsExactly(
                new SheetsColumnAdvisor.ColumnAdvice(4, SheetsColumnAdvisor.Kind.LESSON, LocalDate.of(2026, 9, 10), 1,
                        1.0),
                new SheetsColumnAdvisor.ColumnAdvice(5, SheetsColumnAdvisor.Kind.IGNORE, null, null, 0.5));
        assertThat(advice.warnings()).containsExactly("Стовпець 5 без дати");
    }

    @Test
    void aMalformedAnswerIsARetryableInvalidAnswer() {
        JsonNode output = JSON.readTree("{\"columns\":[{\"index\":\"x\",\"kind\":\"LESSON\"}]}");
        when(assist.ask(any())).thenReturn(new AssistAnswer(null, AssistPurpose.SHEETS_COLUMN_ALIGN, AssistMode.LIVE,
                output, output, Map.of()));

        assertThatThrownBy(() -> advisor.advise(REQUEST))
                .isInstanceOfSatisfying(SheetsColumnAdvisor.AdviceFailedException.class,
                        e -> assertThat(e.code()).isEqualTo(AssistException.AI_ANSWER_INVALID));
        assertThatThrownBy(() -> AssistSheetsColumnAdvisor.advice(JSON.readTree("{\"columns\":[{\"index\":1,"
                + "\"kind\":\"LESSON\",\"date\":\"10.09\"}]}"), false)).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> AssistSheetsColumnAdvisor.advice(JSON.readTree("{\"columns\":[{\"index\":1,"
                + "\"kind\":\"SOMETHING\"}]}"), false)).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> AssistSheetsColumnAdvisor.advice(JSON.readTree("[]"), false))
                .isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    void anAssistFailureBecomesAnAdviceFailureWithItsCode() {
        when(assist.ask(any())).thenThrow(AssistException.budgetExceeded());

        assertThatThrownBy(() -> advisor.advise(REQUEST))
                .isInstanceOfSatisfying(SheetsColumnAdvisor.AdviceFailedException.class, e -> {
                    assertThat(e.code()).isEqualTo(AssistException.AI_BUDGET_EXCEEDED);
                    assertThat(e.getMessage()).contains("ліміт");
                });
    }
}
