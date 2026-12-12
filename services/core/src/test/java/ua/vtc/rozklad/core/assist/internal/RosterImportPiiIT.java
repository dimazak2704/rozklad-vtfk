package ua.vtc.rozklad.core.assist.internal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;
import static ua.vtc.rozklad.core.catalog.ApiTestSupport.id;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import java.io.ByteArrayOutputStream;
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
import org.apache.poi.ss.usermodel.Row;
import org.apache.poi.ss.usermodel.Sheet;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.support.StaticListableBeanFactory;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.web.client.RestClient;
import org.springframework.web.context.WebApplicationContext;
import tools.jackson.databind.json.JsonMapper;
import ua.vtc.rozklad.core.assist.AssistSuggestionRepository;
import ua.vtc.rozklad.core.assist.internal.roster.RosterAdvisorTestAccess;
import ua.vtc.rozklad.core.catalog.ApiTestSupport;
import ua.vtc.rozklad.core.catalog.CatalogQueries;
import ua.vtc.rozklad.core.contingent.ContingentQueries;
import ua.vtc.rozklad.core.contingent.RosterLayoutAdvisor;
import ua.vtc.rozklad.core.contingent.StudentMembershipRepository;
import ua.vtc.rozklad.core.contingent.StudentRepository;
import ua.vtc.rozklad.core.contingent.internal.StudentBulkService;
import ua.vtc.rozklad.core.contingent.internal.roster.RosterImportDtos.AiMode;
import ua.vtc.rozklad.core.contingent.internal.roster.RosterImportDtos.ApplyRequest;
import ua.vtc.rozklad.core.contingent.internal.roster.RosterImportDtos.ImportPreview;
import ua.vtc.rozklad.core.contingent.internal.roster.RosterImportDtos.MappingSource;
import ua.vtc.rozklad.core.contingent.internal.roster.RosterImportDtos.PreviewParams;
import ua.vtc.rozklad.core.contingent.internal.roster.RosterImportService;
import ua.vtc.rozklad.core.contingent.internal.roster.RosterWorkbookReader;
import ua.vtc.rozklad.core.support.CoreIntegrationTest;
import ua.vtc.rozklad.core.support.PiiCanary;
import ua.vtc.rozklad.core.support.TestClock;
import ua.vtc.rozklad.core.support.TestJwts;

/**
 * The roster import's AI path end to end inside core (S-10): the real assist service and HTTP client against a stub
 * importer on a local port. A list of {@link PiiCanary} students the rules cannot read goes to the AI as shapes only:
 * no name part, record book or e-mail local part is in any body that leaves core, and the answer still maps the file.
 */
@CoreIntegrationTest
class RosterImportPiiIT {

    private static final LocalDate SEP_1 = LocalDate.of(2026, 9, 1);
    /** The AI's answer for {@link #canaryList()} in masked form. */
    private static final String LAYOUT = """
            {"output":{"sheet":null,"headerRow":2,"firstDataRow":3,"lastDataRow":null,
             "columns":[{"index":0,"role":"ROW_NUMBER"},{"index":1,"role":"LAST_NAME"},
                        {"index":2,"role":"FIRST_NAME"},{"index":3,"role":"RECORD_BOOK"},
                        {"index":4,"role":"EMAIL"}],
             "nameOrder":"UNKNOWN","confidence":0.9,"warnings":["Ім'я та по батькові в одному стовпці"]},
             "mode":"LIVE"}""";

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
    @Autowired
    private StudentBulkService bulk;
    @Autowired
    private CatalogQueries catalog;
    @Autowired
    private PlatformTransactionManager transactions;

    private HttpServer importer;
    private final List<String> sent = new CopyOnWriteArrayList<>();
    private volatile int answerStatus = 200;
    private volatile String answer;
    private RosterImportService imports;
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
        PiiCanary.seed(students, memberships, group, SEP_1);

        importer = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0);
        importer.createContext("/api/import/ai/assist", this::importer);
        importer.start();
        RestClient rest = RestClient.builder().baseUrl("http://127.0.0.1:" + importer.getAddress().getPort()).build();
        ImporterAssistClient client = new ImporterAssistClient(rest, json);
        AssistService assist = new AssistService(settings, new ProviderStatus(client, properties, appClock), client,
                contingent, suggestions, properties, json, appClock);
        RosterLayoutAdvisor advisor = RosterAdvisorTestAccess.advisor(assist, json);
        StaticListableBeanFactory advisors = new StaticListableBeanFactory();
        advisors.addBean("advisor", advisor);
        imports = new RosterImportService(new RosterWorkbookReader(), bulk, students, catalog,
                advisors.getBeanProvider(RosterLayoutAdvisor.class), transactions, appClock);
        answer = LAYOUT;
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
        byte[] out = (status ? "{\"mode\":\"LIVE\"}" : answer).getBytes(StandardCharsets.UTF_8);
        exchange.getResponseHeaders().add("Content-Type", "application/json");
        exchange.sendResponseHeaders(status ? 200 : answerStatus, out.length);
        exchange.getResponseBody().write(out);
        exchange.close();
    }

    @Test
    void theAiSeesShapesOnlyAndItsAnswerMapsTheFile() throws IOException {
        ImportPreview preview = imports.preview(canaryList(), null, new PreviewParams(group, SEP_1, null, null),
                TestJwts.ADMIN_ID);

        PiiCanary.assertClean(sent);
        assertThat(sent).singleElement().asString()
                .contains("/api/import/ai/assist/STUDENT_LIST_LAYOUT", "Прізвище", "4КІ1", "[RECORD_BOOK]", "[EMAIL]");
        assertThat(preview.mappingSource()).isEqualTo(MappingSource.AI);
        assertThat(preview.ai().mode()).isEqualTo(AiMode.LIVE);
        assertThat(preview.ai().asked()).isTrue();
        assertThat(preview.confidence()).isEqualTo(0.9);
        assertThat(preview.missingRoles()).isEmpty();
        assertThat(preview.warnings()).contains("Ім'я та по батькові в одному стовпці");
        assertThat(preview.bulk()).singleElement().satisfies(run -> {
            assertThat(run.groupCode()).isEqualTo("4КІ1");
            // усі канарки вже в групі: знайдено, нічого нового
            assertThat(run.result().created()).isZero();
            assertThat(run.result().rows()).hasSize(PiiCanary.MARKERS.size());
        });
        assertThat(preview.canApply()).isTrue();
    }

    @Test
    void anAiFailureKeepsTheRulesAndSaysWhetherToRetry() throws IOException {
        answerStatus = 503;
        answer = "{\"code\":\"AI_UNAVAILABLE\"}";

        ImportPreview preview = imports.preview(canaryList(), null, new PreviewParams(group, SEP_1, null, null),
                TestJwts.ADMIN_ID);

        PiiCanary.assertClean(sent);
        assertThat(preview.mappingSource()).isEqualTo(MappingSource.RULES);
        assertThat(preview.ai().failure().code()).isEqualTo("AI_UNAVAILABLE");
        assertThat(preview.ai().failure().retryable()).isTrue();
        assertThat(preview.missingRoles()).extracting(Enum::name).containsExactly("FIRST_NAME");
        assertThat(preview.canApply()).isFalse();

        // ШІ знову відповідає: адміністратор натискає «Спитати ШІ ще раз» (dry run з askAi)
        answerStatus = 200;
        answer = LAYOUT;
        ImportPreview again = imports.apply(new ApplyRequest(preview.suggestionId(), 1, List.of(), group, SEP_1, null,
                null, null, null, null, null, null, true), true, TestJwts.ADMIN_ID);

        PiiCanary.assertClean(sent);
        assertThat(sent).hasSize(2);
        assertThat(again.version()).isEqualTo(2);
        assertThat(again.mappingSource()).isEqualTo(MappingSource.AI);
        assertThat(again.ai().failure()).isNull();
        assertThat(again.canApply()).isTrue();
    }

    /** A list the rules cannot read on their own: first name and patronymic share one column. */
    private static byte[] canaryList() throws IOException {
        try (XSSFWorkbook workbook = new XSSFWorkbook(); ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            Sheet sheet = workbook.createSheet("Канарки");
            sheet.createRow(0).createCell(0).setCellValue("Список групи 4КІ1");
            Row header = sheet.createRow(1);
            String[] titles = {"№", "Прізвище", "Ім'я по батькові", "Залік.", "Контакт"};
            for (int c = 0; c < titles.length; c++) {
                header.createCell(c).setCellValue(titles[c]);
            }
            int r = 2;
            for (PiiCanary.Marker marker : PiiCanary.MARKERS) {
                Row row = sheet.createRow(r);
                row.createCell(0).setCellValue(r - 1);
                row.createCell(1).setCellValue(marker.lastName());
                row.createCell(2).setCellValue(marker.firstName() + " " + marker.middleName());
                row.createCell(3).setCellValue(marker.recordBookNo());
                row.createCell(4).setCellValue(marker.email());
                r++;
            }
            workbook.write(out);
            return out.toByteArray();
        }
    }
}
