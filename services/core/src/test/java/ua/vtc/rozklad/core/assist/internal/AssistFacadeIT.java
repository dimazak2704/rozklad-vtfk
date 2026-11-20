package ua.vtc.rozklad.core.assist.internal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;
import static ua.vtc.rozklad.core.catalog.ApiTestSupport.id;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CopyOnWriteArrayList;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.web.ErrorResponseException;
import org.springframework.web.client.RestClient;
import org.springframework.web.context.WebApplicationContext;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ObjectNode;
import ua.vtc.rozklad.core.assist.AssistAnswer;
import ua.vtc.rozklad.core.assist.AssistException;
import ua.vtc.rozklad.core.assist.AssistMode;
import ua.vtc.rozklad.core.assist.AssistPurpose;
import ua.vtc.rozklad.core.assist.AssistRequest;
import ua.vtc.rozklad.core.assist.AssistSuggestionRepository;
import ua.vtc.rozklad.core.assist.MaskingScope;
import ua.vtc.rozklad.core.assist.RosterEntry;
import ua.vtc.rozklad.core.assist.StoredSuggestion;
import ua.vtc.rozklad.core.catalog.ApiTestSupport;
import ua.vtc.rozklad.core.contingent.ContingentQueries;
import ua.vtc.rozklad.core.contingent.StudentMembershipRepository;
import ua.vtc.rozklad.core.contingent.StudentRef;
import ua.vtc.rozklad.core.contingent.StudentRepository;
import ua.vtc.rozklad.core.shared.error.FieldValidationException;
import ua.vtc.rozklad.core.support.CoreIntegrationTest;
import ua.vtc.rozklad.core.support.PiiCanary;
import ua.vtc.rozklad.core.support.TestClock;
import ua.vtc.rozklad.core.support.TestJwts;

/**
 * The assist facade against PostgreSQL with a stub importer on a local port (the real HTTP client, no token): the
 * roster comes from the contingent, {@link PiiCanary} students never leave core in any body, kept suggestions hold no
 * names, switched-off purposes make no call, stale switch lists are 409 and expired suggestions go away.
 */
@CoreIntegrationTest
class AssistFacadeIT {

    private static final LocalDate SEP_1 = LocalDate.of(2026, 9, 1);
    private static final LocalDate DAY = LocalDate.of(2026, 11, 20);
    private static final Instant NOW = Instant.parse("2026-11-20T08:00:00Z");

    @Autowired
    private WebApplicationContext context;
    @Autowired
    private JdbcTemplate jdbc;
    @Autowired
    private TestClock clock;
    @Autowired
    private ContingentQueries contingent;
    @Autowired
    private StudentRepository students;
    @Autowired
    private StudentMembershipRepository memberships;
    @Autowired
    private PurposeSettingsService settings;
    @Autowired
    private AssistSuggestionRepository suggestions;
    @Autowired
    private AssistSuggestionRetention retention;
    @Autowired
    private AssistProperties properties;
    @Autowired
    private JsonMapper json;
    @Autowired
    private Clock appClock;

    private HttpServer importer;
    private final List<String> sent = new CopyOnWriteArrayList<>();
    private volatile String answer;
    private AssistService assist;
    private UUID group;
    private List<StudentRef> canaries;

    @BeforeEach
    void setUp() throws Exception {
        clock.stopAt(NOW);
        jdbc.execute("TRUNCATE student CASCADE");
        jdbc.execute("DELETE FROM assist_suggestion");
        MockMvc mvc = ApiTestSupport.mockMvc(context);
        mvc.perform(post("/api/admin/specialties").with(TestJwts.admin()).contentType(MediaType.APPLICATION_JSON)
                .content("{\"letters\":\"КІ\",\"name\":\"Комп’ютерна інженерія\"}")).andExpect(status().isCreated());
        group = id(mvc.perform(post("/api/admin/groups").with(TestJwts.admin()).contentType(MediaType.APPLICATION_JSON)
                .content("{\"code\":\"4КІ1\"}")).andExpect(status().isCreated()).andReturn());
        canaries = PiiCanary.seed(students, memberships, group, SEP_1);

        importer = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0);
        importer.createContext("/api/import/ai/assist", this::importer);
        importer.start();
        RestClient rest = RestClient.builder().baseUrl("http://127.0.0.1:" + importer.getAddress().getPort()).build();
        ImporterAssistClient client = new ImporterAssistClient(rest, json);
        assist = new AssistService(settings, new ProviderStatus(client, properties, appClock), client, contingent,
                suggestions, properties, json, appClock);
        answer = "{\"output\":{\"draft\":\"[S1] і [S2] мають борги\"},\"mode\":\"DEMO\"}";
    }

    @AfterEach
    void tearDown() {
        importer.stop(0);
        clock.reset();
        jdbc.execute("DELETE FROM assist_suggestion");
        jdbc.update("UPDATE assist_purpose_setting SET enabled = purpose IN "
                + "('STUDENT_LIST_LAYOUT', 'PROGRAM_TOPICS', 'SHEETS_COLUMN_ALIGN', 'REPORT_INTENT'), updated_by = NULL");
        jdbc.execute("TRUNCATE student CASCADE");
        ApiTestSupport.cleanDatabase(jdbc);
    }

    private void importer(HttpExchange exchange) throws IOException {
        String body = new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8);
        if ("POST".equals(exchange.getRequestMethod())) {
            sent.add(exchange.getRequestURI() + " " + body);
        }
        byte[] out = (exchange.getRequestURI().getPath().endsWith("/status") ? "{\"mode\":\"DEMO\"}" : answer)
                .getBytes(StandardCharsets.UTF_8);
        exchange.getResponseHeaders().add("Content-Type", "application/json");
        exchange.sendResponseHeaders(200, out.length);
        exchange.getResponseBody().write(out);
        exchange.close();
    }

    private void enable(AssistPurpose purpose) {
        settings.update(settings.snapshot().version(), List.of(new PurposeSettingsService.Change(purpose, true)),
                "admin");
    }

    @Test
    void canaryTextNeverLeavesCoreAndNamesComeBackLocally() {
        enable(AssistPurpose.TEXT_DRAFT);
        AssistAnswer result = assist.ask(AssistRequest.text(AssistPurpose.TEXT_DRAFT, MaskingScope.group(group, DAY),
                PiiCanary.text()).keep(TestJwts.KRENTSIN_ID, null));

        PiiCanary.assertClean(sent);
        assertThat(sent).singleElement().asString().contains("/api/import/ai/assist/TEXT_DRAFT", "[S1]", "[S5]",
                "[PHONE]", "[EMAIL]", "\"hashes\":[\"");
        assertThat(result.source()).isEqualTo(AssistMode.DEMO);
        // [S1] = перший згаданий (Квітобродець), [S2] = Ясногорська
        assertThat(result.output().get("draft").asString())
                .isEqualTo("Квітобродець Северин і Ясногорська Огнеслава мають борги");

        String stored = jdbc.queryForObject("SELECT output::text || pseudonyms::text FROM assist_suggestion",
                String.class);
        PiiCanary.assertClean(stored);
        StoredSuggestion kept = assist.suggestion(result.suggestionId(), TestJwts.KRENTSIN_ID).orElseThrow();
        assertThat(kept.pseudonyms()).containsEntry("[S1]", canaries.get(0).id())
                .containsEntry("[S2]", canaries.get(1).id());
        assertThat(assist.suggestion(result.suggestionId(), TestJwts.NEPYIVODA_ID)).isEmpty();
    }

    @Test
    void structuredInputWithRecordBooksAndEmailsIsCleanToo() {
        ObjectNode input = json.createObjectNode();
        var rows = input.putArray("rows");
        for (PiiCanary.Marker marker : PiiCanary.MARKERS) {
            rows.addArray().add(marker.lastName() + " " + marker.firstName() + " " + marker.middleName())
                    .add(marker.recordBookNo()).add(marker.email()).add("бюджет");
        }
        input.putArray("headers").add("ПІБ").add("№ залікової").add("E-mail").add("Фінансування");
        List<RosterEntry> withBooks = canaries.stream().map(ref -> {
            PiiCanary.Marker marker = PiiCanary.MARKERS.get(canaries.indexOf(ref));
            return new RosterEntry(ref.id(), ref.lastName(), ref.firstName(), ref.middleName(),
                    marker.recordBookNo(), marker.email());
        }).toList();
        answer = "{\"output\":{\"name\":0,\"recordBook\":1},\"mode\":\"LIVE\"}";

        AssistAnswer result = assist.ask(AssistRequest.of(AssistPurpose.STUDENT_LIST_LAYOUT,
                MaskingScope.group(group, DAY).with(withBooks), input));

        PiiCanary.assertClean(sent);
        assertThat(sent.getFirst()).contains("[RECORD_BOOK]", "[EMAIL]", "ПІБ", "бюджет");
        assertThat(result.output().toString()).isEqualTo("{\"name\":0,\"recordBook\":1}");
        assertThat(result.suggestionId()).isNull();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM assist_suggestion", Long.class)).isZero();
    }

    @Test
    void aPurposeOffByDefaultMakesNoCall() {
        assertThatThrownBy(() -> assist.ask(AssistRequest.text(AssistPurpose.GROUP_SUMMARY,
                MaskingScope.group(group, DAY), PiiCanary.text())))
                .isInstanceOfSatisfying(AssistException.class,
                        e -> assertThat(e.code()).isEqualTo(AssistException.AI_DISABLED));
        assertThat(sent).isEmpty();
        assertThat(assist.mode(AssistPurpose.GROUP_SUMMARY)).isEqualTo(AssistMode.OFF);
        assertThat(assist.mode(AssistPurpose.STUDENT_LIST_LAYOUT)).isEqualTo(AssistMode.DEMO);
    }

    @Test
    void switchesFollowDec10AndAStaleListIs409() {
        PurposeSettingsService.Snapshot before = settings.snapshot();
        assertThat(before.purposes()).hasSize(AssistPurpose.values().length);
        for (AssistPurpose purpose : AssistPurpose.values()) {
            assertThat(before.enabled(purpose)).as(purpose.name()).isEqualTo(purpose.defaultEnabled());
        }

        PurposeSettingsService.Snapshot after = settings.update(before.version(),
                List.of(new PurposeSettingsService.Change(AssistPurpose.GROUP_SUMMARY, true),
                        new PurposeSettingsService.Change(AssistPurpose.PROGRAM_TOPICS, true)), "admin");
        assertThat(after.version()).isEqualTo(before.version() + 1);
        assertThat(after.enabled(AssistPurpose.GROUP_SUMMARY)).isTrue();
        assertThat(jdbc.queryForObject("SELECT updated_by FROM assist_purpose_setting WHERE purpose = 'GROUP_SUMMARY'",
                String.class)).isEqualTo("admin");

        assertThatThrownBy(() -> settings.update(before.version(),
                List.of(new PurposeSettingsService.Change(AssistPurpose.GROUP_SUMMARY, false)), "admin"))
                .isInstanceOfSatisfying(ErrorResponseException.class, e -> {
                    assertThat(e.getStatusCode().value()).isEqualTo(409);
                    assertThat(e.getBody().getProperties()).containsEntry("code", "ASSIST_PURPOSES_CHANGED");
                });
        assertThat(settings.enabled(AssistPurpose.GROUP_SUMMARY)).isTrue();

        assertThatThrownBy(() -> settings.update(after.version(),
                List.of(new PurposeSettingsService.Change(AssistPurpose.NL_QUERY, true),
                        new PurposeSettingsService.Change(AssistPurpose.NL_QUERY, false)), "admin"))
                .isInstanceOf(FieldValidationException.class);
        // без змін версія та сама
        assertThat(settings.update(after.version(),
                List.of(new PurposeSettingsService.Change(AssistPurpose.GROUP_SUMMARY, true)), "admin").version())
                .isEqualTo(after.version());
    }

    @Test
    void expiredSuggestionsAreNotReadAndArePurged() {
        enable(AssistPurpose.GROUP_SUMMARY);
        answer = "{\"output\":{\"pulse\":\"тиждень спокійний\"},\"mode\":\"DEMO\"}";
        AssistAnswer pulse = assist.ask(AssistRequest.of(AssistPurpose.GROUP_SUMMARY, MaskingScope.group(group, DAY),
                json.createObjectNode().put("absences", "<3")).keep(null, "group:" + group + ":2026-W47"));
        assertThat(assist.latestSuggestion(AssistPurpose.GROUP_SUMMARY, "group:" + group + ":2026-W47"))
                .get().extracting(StoredSuggestion::id).isEqualTo(pulse.suggestionId());

        clock.stopAt(NOW.plus(Duration.ofDays(7)));
        assertThat(assist.latestSuggestion(AssistPurpose.GROUP_SUMMARY, "group:" + group + ":2026-W47")).isEmpty();
        retention.purgeExpired();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM assist_suggestion", Long.class)).isZero();
        assertThat(sent).hasSize(1);
    }
}
