package ua.vtc.rozklad.importer.assist;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.HexFormat;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.annotation.Import;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.JwtRequestPostProcessor;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import ua.vtc.rozklad.importer.ai.AiExtractionPort;
import ua.vtc.rozklad.importer.ai.AiProvider;
import ua.vtc.rozklad.importer.ai.AiPurpose;
import ua.vtc.rozklad.importer.ai.AiUsageRecord;
import ua.vtc.rozklad.importer.ai.AiUsageRepository;
import ua.vtc.rozklad.importer.ai.FakeAiAdapter;
import ua.vtc.rozklad.importer.config.Ids;
import ua.vtc.rozklad.importer.config.TokenRoles;
import ua.vtc.rozklad.importer.support.TestcontainersConfiguration;

/**
 * The assist API on real PostgreSQL with the fake provider (ROADMAP 0b-5a): the wire contract core's
 * {@code ImporterAssistClient} uses, usage rows with the provider, the guard before any provider call and the
 * budget. Names are synthetic.
 */
@SpringBootTest(properties = {"app.ai.provider=fake", "app.ai.daily-budget-usd=1.00"})
@AutoConfigureMockMvc
@Import(TestcontainersConfiguration.class)
class AssistControllerIT {

    private static final String SALT = "aXQtc2FsdA";

    @Autowired
    MockMvc mockMvc;

    @Autowired
    AiExtractionPort aiPort;

    @Autowired
    AiUsageRepository aiUsage;

    @Autowired
    JdbcTemplate jdbc;

    @BeforeEach
    void setUp() {
        aiUsage.deleteAllInBatch();
        fake().reset();
    }

    @Test
    void coreGetsTheAnswerAndTheCallIsRecordedWithItsProvider() throws Exception {
        mockMvc.perform(assist("STUDENT_LIST_LAYOUT", """
                        {"input":{"sheets":[{"name":"Аркуш1","rows":[["№","ПІБ"],["1","[S1]"]]}]},
                         "guard":{"salt":"%s","hashes":["%s"],"allowlist":["[S1]","[RECORD_BOOK]"]}}
                        """.formatted(SALT, hash("зорянчук"))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.purpose").value("STUDENT_LIST_LAYOUT"))
                .andExpect(jsonPath("$.mode").value("LIVE"))
                .andExpect(jsonPath("$.provider").value("fake"))
                .andExpect(jsonPath("$.output.firstDataRow").value(3))
                .andExpect(jsonPath("$.output.columns[1].role").value("FULL_NAME"))
                .andExpect(jsonPath("$.inputTokens").value(100));

        assertThat(fake().requests()).singleElement()
                .satisfies(request -> assertThat(request.instruction()).contains("<input>").contains("[S1]"));
        assertThat(jdbc.queryForList("select purpose || '/' || provider || '/' || outcome from ai_usage", String.class))
                .containsExactly("STUDENT_LIST_LAYOUT/fake/SUCCESS");

        mockMvc.perform(get("/api/import/ai/usage").with(token("ADMIN")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.mode").value("LIVE"))
                .andExpect(jsonPath("$.provider").value("fake"))
                .andExpect(jsonPath("$.purposes[0].purpose").value("STUDENT_LIST_LAYOUT"))
                .andExpect(jsonPath("$.purposes[0].calls").value(1))
                .andExpect(jsonPath("$.today.calls").value(1));
    }

    @Test
    void statusTellsCoreTheMode() throws Exception {
        mockMvc.perform(get("/api/import/ai/assist/status").with(core()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.mode").value("LIVE"))
                .andExpect(jsonPath("$.provider").value("fake"));
    }

    @Test
    void personalDataIsRejectedBeforeAnyProviderCall() throws Exception {
        mockMvc.perform(assist("TEXT_DRAFT", """
                        {"input":{"context":"Зорянчукові пропуски, пишіть zorianchuk@example.com"},
                         "guard":{"salt":"%s","hashes":["%s"],"allowlist":["[S1]"]}}
                        """.formatted(SALT, hash("зорянчукові"))))
                .andExpect(status().isUnprocessableContent())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON))
                .andExpect(jsonPath("$.code").value("AI_PAYLOAD_REJECTED"))
                .andExpect(jsonPath("$.type").value("urn:rozklad:problem:ai-payload-rejected"))
                .andExpect(jsonPath("$.reasons[0]").value("ROSTER_NAME"))
                .andExpect(jsonPath("$.reasons[1]").value("EMAIL"))
                .andExpect(jsonPath("$.detail").value(org.hamcrest.Matchers.not(
                        org.hamcrest.Matchers.containsString("Зорянчук"))));

        assertThat(fake().requests()).isEmpty();
        assertThat(aiUsage.count()).isZero();
    }

    @Test
    void anExhaustedBudgetIs429WithoutACall() throws Exception {
        LocalDate today = LocalDate.now(ZoneId.of("Europe/Kyiv"));
        aiUsage.save(new AiUsageRecord(Ids.newId(), Instant.now(), today, AiPurpose.ORDER_DOCUMENT,
                AiProvider.ANTHROPIC, "claude-sonnet-5-5", 100_000, 50_000, new BigDecimal("1.200000"),
                AiUsageRecord.Outcome.SUCCESS, null));

        mockMvc.perform(assist("REPORT_INTENT", body("{\"query\":\"список групи\"}")))
                .andExpect(status().isTooManyRequests())
                .andExpect(jsonPath("$.code").value("AI_BUDGET_EXCEEDED"));

        assertThat(fake().requests()).isEmpty();
    }

    @Test
    void theDailyCapOfAPurposeCountsTodaysCalls() throws Exception {
        LocalDate today = LocalDate.now(ZoneId.of("Europe/Kyiv"));
        for (int i = 0; i < 30; i++) {
            aiUsage.save(new AiUsageRecord(Ids.newId(), Instant.now(), today, AiPurpose.PED_COUNCIL_NARRATIVE,
                    AiProvider.DEMO, "demo", 0, 0, BigDecimal.ZERO, AiUsageRecord.Outcome.SUCCESS, null));
        }

        mockMvc.perform(assist("PED_COUNCIL_NARRATIVE", body("{\"semester\":1}")))
                .andExpect(status().isTooManyRequests())
                .andExpect(jsonPath("$.code").value("AI_BUDGET_EXCEEDED"));
        mockMvc.perform(assist("GROUP_SUMMARY", body("{\"week\":\"2026-11-16\"}")))
                .andExpect(status().isOk());
    }

    @Test
    void anAnswerOutsideTheSchemaIs502AndRecordedAsInvalid() throws Exception {
        fake().reply(AiPurpose.NL_QUERY, "{\"intent\":\"WEATHER\"}", 300, 20);

        mockMvc.perform(assist("NL_QUERY", body("{\"question\":\"хто має борги?\"}")))
                .andExpect(status().isBadGateway())
                .andExpect(jsonPath("$.code").value("AI_ANSWER_INVALID"));

        assertThat(jdbc.queryForList("select outcome from ai_usage", String.class)).containsExactly("INVALID");
    }

    @Test
    void contractErrors() throws Exception {
        mockMvc.perform(assist("WEATHER", body("{}")))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.code").value("AI_PURPOSE_UNKNOWN"));
        mockMvc.perform(assist("ORDER_DOCUMENT", body("{}")))
                .andExpect(status().isNotFound());
        mockMvc.perform(assist("TEXT_DRAFT", "{\"input\":{}}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("guard"));
        mockMvc.perform(assist("TEXT_DRAFT", """
                        {"input":{},"guard":{"salt":"s","hashes":["NOT-A-HASH"]}}"""))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value(org.hamcrest.Matchers.startsWith("guard.hashes")));
        mockMvc.perform(post("/api/import/ai/assist/TEXT_DRAFT").with(token("ADMIN"))
                        .contentType(MediaType.APPLICATION_JSON).content(body("{}")))
                .andExpect(status().isForbidden());
        assertThat(fake().requests()).isEmpty();
    }

    @Test
    void theMigrationKnowsEveryPurposeAndOnlyTheThreeProviders() {
        for (AiPurpose purpose : AiPurpose.values()) {
            jdbc.update("insert into ai_usage (id, occurred_at, usage_date, purpose, provider, model, outcome) "
                    + "values (?, now(), current_date, ?, 'demo', 'demo', 'SUCCESS')", UUID.randomUUID(), purpose.name());
        }
        assertThat(aiUsage.count()).isEqualTo(AiPurpose.values().length);
        assertThatThrownBy(() -> jdbc.update("insert into ai_usage (id, occurred_at, usage_date, purpose, provider, "
                + "model, outcome) values (?, now(), current_date, 'TEXT_DRAFT', 'openai', 'x', 'SUCCESS')",
                UUID.randomUUID())).isInstanceOf(DataIntegrityViolationException.class);
        assertThat(jdbc.queryForObject("select provider from ai_usage limit 1", String.class)).isEqualTo("demo");
    }

    private FakeAiAdapter fake() {
        return (FakeAiAdapter) aiPort;
    }

    private static MockHttpServletRequestBuilder assist(String purpose, String json) {
        return post("/api/import/ai/assist/{purpose}", purpose).with(core())
                .contentType(MediaType.APPLICATION_JSON).content(json);
    }

    private static String body(String input) {
        return "{\"input\":" + input + ",\"guard\":{\"salt\":\"" + SALT + "\",\"hashes\":[],\"allowlist\":[\"[S1]\"]}}";
    }

    private static JwtRequestPostProcessor core() {
        return jwt().jwt(token -> token.claim("roles", List.of("SERVICE", "SERVICE_CORE"))
                        .claim("preferred_username", "service-account-rozklad-core"))
                .authorities(TokenRoles::authorities);
    }

    private static JwtRequestPostProcessor token(String role) {
        return jwt().jwt(token -> token.claim("roles", List.of(role))).authorities(TokenRoles::authorities);
    }

    private static String hash(String form) {
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256")
                    .digest((SALT + ":" + form).getBytes(StandardCharsets.UTF_8));
            return HexFormat.of().formatHex(digest, 0, 16);
        } catch (java.security.NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }
}
