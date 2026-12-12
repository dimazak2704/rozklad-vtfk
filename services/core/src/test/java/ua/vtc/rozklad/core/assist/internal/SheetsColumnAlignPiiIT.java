package ua.vtc.rozklad.core.assist.internal;

import static org.assertj.core.api.Assertions.assertThat;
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
import org.springframework.web.client.RestClient;
import org.springframework.web.context.WebApplicationContext;
import tools.jackson.databind.json.JsonMapper;
import ua.vtc.rozklad.core.assist.AssistSuggestionRepository;
import ua.vtc.rozklad.core.assist.internal.sheets.SheetsAdvisorTestAccess;
import ua.vtc.rozklad.core.catalog.ApiTestSupport;
import ua.vtc.rozklad.core.contingent.ContingentQueries;
import ua.vtc.rozklad.core.contingent.StudentMembershipRepository;
import ua.vtc.rozklad.core.contingent.StudentRepository;
import ua.vtc.rozklad.core.journal.SheetsColumnAdvisor;
import ua.vtc.rozklad.core.support.CoreIntegrationTest;
import ua.vtc.rozklad.core.support.PiiCanary;
import ua.vtc.rozklad.core.support.TestClock;
import ua.vtc.rozklad.core.support.TestJwts;

/**
 * The Sheets migration's AI step end to end inside core (A-01, §4.3.4): the real assist service and HTTP client
 * against a stub importer on a local port. A header that names a {@link PiiCanary} student («Опитування …», a teacher's
 * habit) is masked against the group's roster before it leaves core; the answer still places the column and the
 * unmasked warning names the student again.
 */
@CoreIntegrationTest
class SheetsColumnAlignPiiIT {

    private static final LocalDate FROM = LocalDate.of(2026, 9, 1);
    private static final LocalDate TO = LocalDate.of(2026, 12, 30);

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
    private AssistProperties properties;
    @Autowired
    private JsonMapper json;
    @Autowired
    private Clock appClock;

    private HttpServer importer;
    private final List<String> sent = new CopyOnWriteArrayList<>();
    private SheetsColumnAdvisor advisor;
    private UUID group;

    @BeforeEach
    void setUp() throws Exception {
        clock.stopAt(Instant.parse("2026-11-20T08:00:00Z"));
        jdbc.execute("TRUNCATE student CASCADE");
        MockMvc mvc = ApiTestSupport.mockMvc(context);
        mvc.perform(post("/api/admin/specialties").with(TestJwts.admin()).contentType(MediaType.APPLICATION_JSON)
                .content("{\"letters\":\"КІ\",\"name\":\"Комп’ютерна інженерія\"}")).andExpect(status().isCreated());
        group = id(mvc.perform(post("/api/admin/groups").with(TestJwts.admin()).contentType(MediaType.APPLICATION_JSON)
                .content("{\"code\":\"4КІ1\"}")).andExpect(status().isCreated()).andReturn());
        PiiCanary.seed(students, memberships, group, FROM);

        importer = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0);
        importer.createContext("/api/import/ai/assist", this::importer);
        importer.start();
        RestClient rest = RestClient.builder().baseUrl("http://127.0.0.1:" + importer.getAddress().getPort()).build();
        ImporterAssistClient client = new ImporterAssistClient(rest, json);
        AssistService assist = new AssistService(settings, new ProviderStatus(client, properties, appClock), client,
                contingent, suggestions, properties, json, appClock);
        advisor = SheetsAdvisorTestAccess.advisor(assist, json);
    }

    @AfterEach
    void tearDown() {
        importer.stop(0);
        clock.reset();
        jdbc.execute("TRUNCATE student CASCADE");
        ApiTestSupport.cleanDatabase(jdbc);
    }

    private void importer(HttpExchange exchange) throws IOException {
        String body = new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8);
        boolean status = exchange.getRequestURI().getPath().endsWith("/status");
        if ("POST".equals(exchange.getRequestMethod())) {
            sent.add(exchange.getRequestURI() + " " + body);
        }
        // відповідь ШІ повторює псевдонім із заголовка: core має повернути прізвище
        String token = body.replaceAll("(?s).*Опитування (\\[[A-Z_0-9]+]).*", "$1");
        String answer = """
                {"output":{"columns":[{"index":5,"kind":"LESSON","date":"2026-09-10","pair":1,"confidence":0.7}],
                 "warnings":["Стовпець «Опитування %s» схожий на пару 10.09"]},"mode":"LIVE"}""".formatted(token);
        byte[] out = (status ? "{\"mode\":\"LIVE\"}" : answer).getBytes(StandardCharsets.UTF_8);
        exchange.getResponseHeaders().add("Content-Type", "application/json");
        exchange.sendResponseHeaders(200, out.length);
        exchange.getResponseBody().write(out);
        exchange.close();
    }

    @Test
    void aStudentsSurnameInAHeaderNeverLeavesCore() {
        PiiCanary.Marker canary = PiiCanary.MARKERS.getFirst();
        String header = "Опитування " + canary.lastName();

        SheetsColumnAdvisor.Advice advice = advisor.advise(new SheetsColumnAdvisor.Request(
                List.of(new SheetsColumnAdvisor.ColumnSample(5, header, 12, List.of("5", "4", "н"))),
                List.of(new SheetsColumnAdvisor.Lesson(LocalDate.of(2026, 9, 10), 1)), group, FROM, TO));

        PiiCanary.assertClean(sent);
        assertThat(sent).singleElement().asString()
                .contains("/api/import/ai/assist/SHEETS_COLUMN_ALIGN", "Опитування [", "2026-09-10")
                .doesNotContain(canary.lastName());
        assertThat(advice.demo()).isFalse();
        assertThat(advice.columns()).containsExactly(new SheetsColumnAdvisor.ColumnAdvice(5,
                SheetsColumnAdvisor.Kind.LESSON, LocalDate.of(2026, 9, 10), 1, 0.7));
        assertThat(advice.warnings()).singleElement().asString().contains(canary.lastName());
    }
}
