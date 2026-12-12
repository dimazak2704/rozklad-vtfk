package ua.vtc.rozklad.core.assist.internal.ask;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.hamcrest.Matchers.hasSize;
import static org.hamcrest.Matchers.notNullValue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import jakarta.persistence.EntityManager;
import java.io.IOException;
import java.math.BigDecimal;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CopyOnWriteArrayList;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.test.web.servlet.request.RequestPostProcessor;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.ErrorResponseException;
import org.springframework.web.context.WebApplicationContext;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import ua.vtc.rozklad.core.assist.AssistFacade;
import ua.vtc.rozklad.core.assist.AssistMode;
import ua.vtc.rozklad.core.assist.AssistPurpose;
import ua.vtc.rozklad.core.assist.internal.AssistTestAccess;
import ua.vtc.rozklad.core.assist.internal.PurposeSettingsService;
import ua.vtc.rozklad.core.assist.internal.ask.AskDtos.DraftDto;
import ua.vtc.rozklad.core.assist.internal.ask.AskDtos.DraftKind;
import ua.vtc.rozklad.core.assist.internal.ask.AskDtos.DraftRequest;
import ua.vtc.rozklad.core.assist.internal.ask.AskDtos.DraftTone;
import ua.vtc.rozklad.core.assist.internal.ask.AskDtos.InterpretDto;
import ua.vtc.rozklad.core.assist.internal.ask.AskDtos.Source;
import ua.vtc.rozklad.core.calendar.CalendarQueries;
import ua.vtc.rozklad.core.catalog.ApiTestSupport;
import ua.vtc.rozklad.core.catalog.CatalogQueries;
import ua.vtc.rozklad.core.contingent.ContingentQueries;
import ua.vtc.rozklad.core.contingent.StudentMembershipRepository;
import ua.vtc.rozklad.core.contingent.StudentRef;
import ua.vtc.rozklad.core.contingent.StudentRepository;
import ua.vtc.rozklad.core.curator.CuratorFixture;
import ua.vtc.rozklad.core.journal.JournalQueries;
import ua.vtc.rozklad.core.shared.security.CurrentUser;
import ua.vtc.rozklad.core.support.CoreIntegrationTest;
import ua.vtc.rozklad.core.support.PiiCanary;
import ua.vtc.rozklad.core.support.StatementCounter;
import ua.vtc.rozklad.core.support.TestClock;
import ua.vtc.rozklad.core.support.TestJwts;

/**
 * Questions and drafts (A-02, A-03) against PostgreSQL. Over HTTP with the real wiring (NL_QUERY and TEXT_DRAFT are
 * off by default, DEC-10): the rules answer alone, the scope is checked before any read (another curator, a
 * gradebook owner's other disciplines) and results come from the journal. With the real assist facade against a stub
 * importer: {@link PiiCanary} names never leave core, a question the rules read whole makes no call, the hourly
 * limit falls back to the rules for questions and is 429 for drafts. 4КІ1 is curated by Кренцін, Погосян owns its
 * СТП gradebook only, 4КІ2 is curated by Непийвода.
 */
@CoreIntegrationTest
@ExtendWith(OutputCaptureExtension.class)
class AskQueryIT {

    private static final LocalDate SEP_1 = LocalDate.of(2026, 9, 1);

    @Autowired
    private WebApplicationContext context;
    @Autowired
    private TransactionTemplate transaction;
    @Autowired
    private EntityManager entityManager;
    @Autowired
    private JdbcTemplate jdbc;
    @Autowired
    private TestClock clock;
    @Autowired
    private JsonMapper json;
    @Autowired
    private StudentRepository students;
    @Autowired
    private StudentMembershipRepository memberships;
    @Autowired
    private PurposeSettingsService settings;
    @Autowired
    private AskScopeResolver scopes;
    @Autowired
    private CalendarQueries calendar;
    @Autowired
    private CatalogQueries catalog;
    @Autowired
    private JournalQueries journal;
    @Autowired
    private ContingentQueries contingent;
    @Autowired
    private QueryExecutor executor;
    @Autowired
    private Clock appClock;

    private MockMvc mvc;
    private CuratorFixture fixture;
    private List<UUID> group;
    private UUID otherGroupStudent;
    private List<StudentRef> canaries;

    private HttpServer importer;
    private final List<String> sent = new CopyOnWriteArrayList<>();
    private volatile String answer;

    @BeforeEach
    void setUp() throws IOException {
        clock.stopAt(CuratorFixture.NOW);
        mvc = ApiTestSupport.mockMvc(context);
        fixture = new CuratorFixture(transaction, entityManager, jdbc).create();
        group = fixture.students(fixture.group, 3);
        otherGroupStudent = fixture.students(fixture.otherGroup, 1).getFirst();
        canaries = PiiCanary.seed(students, memberships, fixture.group.getId(), SEP_1);
        fixture.schedule.load(fixture.semester, fixture.group, fixture.stp, 40, fixture.stranger);
        // перший: 4 год з СТП у жовтні; другий: 2 год з НДКС у жовтні; канарка: 2 год з СТП у листопаді
        fixture.absent(fixture.stpBook, group.get(0), LocalDate.of(2026, 10, 5), 1);
        fixture.absent(fixture.stpBook, group.get(0), LocalDate.of(2026, 10, 6), 1);
        fixture.absent(fixture.ndksBook, group.get(1), LocalDate.of(2026, 10, 7), 2);
        fixture.absent(fixture.stpBook, canaries.getFirst().id(), LocalDate.of(2026, 11, 2), 1);

        importer = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0);
        importer.createContext("/api/import/ai/assist", this::importer);
        importer.start();
    }

    @AfterEach
    void tearDown() {
        importer.stop(0);
        clock.reset();
        jdbc.update("UPDATE assist_purpose_setting SET enabled = purpose IN "
                + "('STUDENT_LIST_LAYOUT', 'PROGRAM_TOPICS', 'SHEETS_COLUMN_ALIGN', 'REPORT_INTENT'), updated_by = NULL");
        jdbc.execute("DELETE FROM assist_suggestion");
        fixture.cleanUp();
    }

    private void importer(HttpExchange exchange) throws IOException {
        String body = new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8);
        if ("POST".equals(exchange.getRequestMethod())) {
            sent.add(exchange.getRequestURI() + " " + body);
        }
        byte[] out = (exchange.getRequestURI().getPath().endsWith("/status") ? "{\"mode\":\"LIVE\"}" : answer)
                .getBytes(StandardCharsets.UTF_8);
        exchange.getResponseHeaders().add("Content-Type", "application/json");
        exchange.sendResponseHeaders(200, out.length);
        exchange.getResponseBody().write(out);
        exchange.close();
    }

    private ResultActions ask(RequestPostProcessor jwt, String question) throws Exception {
        return mvc.perform(get("/api/assist/query").param("q", question).with(jwt));
    }

    private ResultActions run(RequestPostProcessor jwt, Object dsl) throws Exception {
        return mvc.perform(post("/api/assist/query/run").with(jwt).contentType(MediaType.APPLICATION_JSON)
                .content(dsl instanceof String text ? text : json.writeValueAsString(dsl)));
    }

    private JsonNode dslOf(ResultActions interpreted) throws Exception {
        return json.readTree(ApiTestSupport.body(interpreted.andReturn())).get("dsl");
    }

    private QueryDsl absences(UUID disciplineId) {
        return new QueryDsl(QueryMetric.ABSENCE_HOURS, new QueryDsl.Scope(fixture.group.getId(), disciplineId, null),
                new QueryDsl.Period(SEP_1, CuratorFixture.TODAY), QueryComparator.GT, BigDecimal.ZERO,
                QueryGroupBy.STUDENT, QueryOrder.DESC, 100);
    }

    private void enable(AssistPurpose purpose) {
        settings.update(settings.snapshot().version(), List.of(new PurposeSettingsService.Change(purpose, true)),
                "admin");
    }

    private AskQueryService queries(AssistFacade assist, int callsPerHour) {
        AskProperties properties = new AskProperties(callsPerHour, 500, 2000, 20);
        return new AskQueryService(scopes, calendar, catalog, journal, contingent, assist, executor,
                new AskRateLimiter(properties, appClock), properties, json, appClock);
    }

    private AskDraftService drafts(AssistFacade assist, int callsPerHour) {
        AskProperties properties = new AskProperties(callsPerHour, 500, 2000, 20);
        return new AskDraftService(scopes, catalog, contingent, assist, new AskRateLimiter(properties, appClock),
                properties, json, appClock);
    }

    private AssistFacade stubFacade() {
        return AssistTestAccess.facade(context, "http://127.0.0.1:" + importer.getAddress().getPort());
    }

    private static CurrentUser curator() {
        return new CurrentUser(TestJwts.KRENTSIN_ID, "krentsin", java.util.Set.of("TEACHER"));
    }

    @Test
    void theCuratorAsksAndRunsWithTheRulesAlone() throws Exception {
        ResultActions interpreted = ask(fixture.curatorJwt(), "хто має більше 2 год пропусків у 4КІ1 за жовтень")
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andExpect(jsonPath("$.source").value("RULES"))
                .andExpect(jsonPath("$.complete").value(true))
                .andExpect(jsonPath("$.clarification").doesNotExist())
                .andExpect(jsonPath("$.dsl.metric").value("ABSENCE_HOURS"))
                .andExpect(jsonPath("$.dsl.scope.groupId").value(fixture.group.getId().toString()))
                .andExpect(jsonPath("$.dsl.period.from").value("2026-10-01"))
                .andExpect(jsonPath("$.dsl.period.to").value("2026-10-31"))
                .andExpect(jsonPath("$.dsl.comparator").value("GT"))
                .andExpect(jsonPath("$.interpretation.text", notNullValue()))
                .andExpect(jsonPath("$.options.groups", hasSize(1)))
                .andExpect(jsonPath("$.options.disciplines", hasSize(2)));

        run(fixture.curatorJwt(), json.writeValueAsString(dslOf(interpreted)))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andExpect(jsonPath("$.total").value(1))
                .andExpect(jsonPath("$.rows", hasSize(1)))
                .andExpect(jsonPath("$.rows[0].student.id").value(group.get(0).toString()))
                .andExpect(jsonPath("$.rows[0].value").value(4))
                .andExpect(jsonPath("$.columns[0].key").value("student"));

        run(fixture.curatorJwt(), absences(fixture.ndks.getId()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.rows", hasSize(1)))
                .andExpect(jsonPath("$.rows[0].student.id").value(group.get(1).toString()));
    }

    @Test
    void withTheAiOffAnUnreadableQuestionGetsAClarification() throws Exception {
        ask(fixture.curatorJwt(), "як там справи у 4КІ1?")
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.source").value("RULES"))
                .andExpect(jsonPath("$.complete").value(false))
                .andExpect(jsonPath("$.clarification", notNullValue()))
                .andExpect(jsonPath("$.notices[0].code").value("AI_DISABLED"));
        ask(fixture.curatorJwt(), "рейтинг 4КІ1")
                .andExpect(jsonPath("$.complete").value(false))
                .andExpect(jsonPath("$.clarification").value(org.hamcrest.Matchers.containsString("рейтингу")));
    }

    @Test
    void anotherCuratorAndForeignDisciplinesAreForbidden() throws Exception {
        ask(fixture.otherCuratorJwt(), "пропуски 4КІ1 за жовтень")
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value(AskProblems.SCOPE_FORBIDDEN));
        run(fixture.otherCuratorJwt(), absences(null))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value(AskProblems.SCOPE_FORBIDDEN));

        // Погосян веде лише СТП у 4КІ1: НДКС не бачить ні фільтром, ні в загальному підсумку
        run(fixture.strangerJwt(), absences(fixture.ndks.getId()))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value(AskProblems.SCOPE_FORBIDDEN));
        run(fixture.strangerJwt(), absences(null))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.total").value(2))
                .andExpect(jsonPath("$.rows[0].student.id").value(group.get(0).toString()))
                .andExpect(jsonPath("$.rows[1].student.id").value(canaries.getFirst().id().toString()));
        ask(fixture.strangerJwt(), "пропуски 4КІ1 за жовтень")
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.options.disciplines", hasSize(1)))
                .andExpect(jsonPath("$.options.disciplines[0].id").value(fixture.stp.getId().toString()));

        // студент чужої групи — не знайдено, а не «заборонено»
        QueryDsl foreignStudent = new QueryDsl(QueryMetric.ABSENCE_HOURS,
                new QueryDsl.Scope(fixture.group.getId(), null, otherGroupStudent),
                new QueryDsl.Period(SEP_1, CuratorFixture.TODAY), null, null, QueryGroupBy.DISCIPLINE,
                QueryOrder.DESC, 100);
        run(fixture.curatorJwt(), foreignStudent)
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.code").value(AskProblems.STUDENT_NOT_FOUND));

        run(TestJwts.admin(), absences(null)).andExpect(status().isOk()).andExpect(jsonPath("$.total").value(3));
    }

    @Test
    void invalidQuestionsAndQueriesAre400() throws Exception {
        ask(fixture.curatorJwt(), "   ").andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("q"));
        ask(fixture.curatorJwt(), "п".repeat(501)).andExpect(status().isBadRequest());
        String tooMany = json.writeValueAsString(absences(null)).replace("\"limit\":100", "\"limit\":101");
        run(fixture.curatorJwt(), tooMany).andExpect(status().isBadRequest());
        String unknownMetric = json.writeValueAsString(absences(null)).replace("ABSENCE_HOURS", "DROP_TABLE");
        run(fixture.curatorJwt(), unknownMetric).andExpect(status().isBadRequest());
        run(fixture.curatorJwt(), json.writeValueAsString(absences(null)).replace("\"threshold\":0",
                "\"threshold\":null")).andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("threshold"));
        mvc.perform(post("/api/assist/draft").with(fixture.curatorJwt()).contentType(MediaType.APPLICATION_JSON)
                .content("{\"kind\":\"PARENT_MESSAGE\",\"context\":\" \"}")).andExpect(status().isBadRequest());
    }

    @Test
    void aDraftWithTheAiOffIs503() throws Exception {
        mvc.perform(post("/api/assist/draft").with(fixture.curatorJwt()).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"kind\":\"GROUP_ANNOUNCEMENT\",\"context\":\"Завтра екскурсія о 9:00\"}"))
                .andExpect(status().isServiceUnavailable())
                .andExpect(jsonPath("$.code").value("AI_DISABLED"));
    }

    @Test
    void aQuestionAboutACanaryTheRulesReadWholeMakesNoCall(CapturedOutput output) {
        enable(AssistPurpose.NL_QUERY);
        answer = "{\"output\":{\"intent\":\"UNKNOWN\",\"filters\":{},\"clarification\":\"?\"},\"mode\":\"LIVE\"}";

        InterpretDto result = queries(stubFacade(), 60).interpret("чому Квітобродець має 40 год", curator());

        assertThat(sent).as("the rules read the whole question: nothing goes to the AI").isEmpty();
        assertThat(result.source()).isEqualTo(Source.RULES);
        assertThat(result.complete()).isTrue();
        assertThat(result.dsl().metric()).isEqualTo(QueryMetric.ABSENCE_HOURS);
        assertThat(result.dsl().scope().studentId()).isEqualTo(canaries.getFirst().id());
        assertThat(result.dsl().scope().groupId()).isEqualTo(fixture.group.getId());
        assertThat(result.dsl().groupBy()).isEqualTo(QueryGroupBy.DISCIPLINE);
        PiiCanary.assertClean(output.getOut() + output.getErr());
    }

    @Test
    void theAiGetsTheQuestionMaskedAndItsPseudonymsMapBack(CapturedOutput output) {
        enable(AssistPurpose.NL_QUERY);
        answer = """
                {"output":{"intent":"ABSENCES","filters":{"groupCode":null,"student":"[S1]","discipline":null,
                 "from":"2026-11-01","to":"2026-11-30","threshold":null},"clarification":null},"mode":"LIVE"}""";

        InterpretDto result = queries(stubFacade(), 60).interpret("як справи в Ясногорської Огнеслави?", curator());

        PiiCanary.assertClean(sent);
        assertThat(sent).singleElement().asString().contains("/api/import/ai/assist/NL_QUERY", "[S1]", "4КІ1");
        assertThat(result.source()).isEqualTo(Source.LIVE);
        assertThat(result.dsl().metric()).isEqualTo(QueryMetric.ABSENCE_HOURS);
        assertThat(result.dsl().scope().studentId()).isEqualTo(canaries.get(1).id());
        assertThat(result.dsl().period()).isEqualTo(new QueryDsl.Period(LocalDate.of(2026, 11, 1),
                LocalDate.of(2026, 11, 30)));
        assertThat(result.interpretation().text()).contains("Ясногорська Огнеслава");
        PiiCanary.assertClean(output.getOut() + output.getErr());
    }

    @Test
    void overTheHourlyLimitQuestionsFallBackToTheRulesAndDraftsAre429() {
        enable(AssistPurpose.NL_QUERY);
        answer = "{\"output\":{\"intent\":\"GRADES\",\"filters\":{},\"clarification\":null},\"mode\":\"LIVE\"}";
        AskQueryService queries = queries(stubFacade(), 1);

        assertThat(queries.interpret("як там 4КІ1?", curator()).source()).isEqualTo(Source.LIVE);
        InterpretDto limited = queries.interpret("як там 4КІ1?", curator());
        assertThat(limited.source()).isEqualTo(Source.RULES);
        assertThat(limited.notices()).extracting(AskDtos.Notice::code).contains(AskProblems.RATE_LIMITED);
        assertThat(sent).hasSize(1);

        enable(AssistPurpose.TEXT_DRAFT);
        AskDraftService drafts = drafts(stubFacade(), 1);
        answer = "{\"output\":{\"draft\":\"Оголошення\",\"alternatives\":[]},\"mode\":\"LIVE\"}";
        DraftRequest request = new DraftRequest(DraftKind.GROUP_ANNOUNCEMENT, null, "Завтра екскурсія",
                fixture.group.getId(), null, null);
        drafts.draft(request, curator());
        assertThatThrownBy(() -> drafts.draft(request, curator()))
                .isInstanceOfSatisfying(ErrorResponseException.class, e -> {
                    assertThat(e.getStatusCode().value()).isEqualTo(429);
                    assertThat(e.getBody().getProperties()).containsEntry("code", AskProblems.RATE_LIMITED);
                    assertThat(e.getHeaders().getFirst(HttpHeaders.RETRY_AFTER)).isNotBlank();
                });
    }

    @Test
    void aDraftAboutCanariesIsMaskedAndTheNamesComeBack(CapturedOutput output) {
        enable(AssistPurpose.TEXT_DRAFT);
        answer = """
                {"output":{"draft":"Шановні батьки! [S1] пропустив чотири пари.",
                 "alternatives":["[S1] пропустив пари, просимо зв'язатися з куратором."]},"mode":"DEMO"}""";
        DraftRequest request = new DraftRequest(DraftKind.PARENT_MESSAGE, DraftTone.FRIENDLY,
                "Квітобродцю треба пояснити пропуски, а Сашко Буйвітер (canary.five@demo.rozklad.local) приніс довідку",
                fixture.group.getId(), canaries.getFirst().id(), "СТП");

        DraftDto draft = drafts(stubFacade(), 60).draft(request, curator());

        PiiCanary.assertClean(sent);
        assertThat(sent).singleElement().asString().contains("/api/import/ai/assist/TEXT_DRAFT", "[S1]", "[EMAIL]",
                "PARENT_MESSAGE");
        assertThat(draft.source()).isEqualTo(AssistMode.DEMO);
        assertThat(draft.draft()).isEqualTo("Шановні батьки! Квітобродець Северин пропустив чотири пари.");
        assertThat(draft.alternatives()).singleElement().asString().startsWith("Квітобродець Северин");
        PiiCanary.assertClean(output.getOut() + output.getErr());
    }

    @Test
    void draftsOutsideTheCallersGroupsAreRefusedBeforeAnyCall() {
        enable(AssistPurpose.TEXT_DRAFT);
        answer = "{\"output\":{\"draft\":\"x\",\"alternatives\":[]},\"mode\":\"LIVE\"}";
        AskDraftService drafts = drafts(stubFacade(), 60);
        CurrentUser other = new CurrentUser(TestJwts.NEPYIVODA_ID, "nepyivoda", java.util.Set.of("TEACHER"));

        assertThatThrownBy(() -> drafts.draft(new DraftRequest(DraftKind.GROUP_ANNOUNCEMENT, null, "Збори",
                fixture.group.getId(), null, null), other))
                .isInstanceOfSatisfying(ErrorResponseException.class,
                        e -> assertThat(e.getStatusCode().value()).isEqualTo(403));
        assertThatThrownBy(() -> drafts.draft(new DraftRequest(DraftKind.STUDENT_MESSAGE, null, "Підійди",
                null, otherGroupStudent, null), curator()))
                .isInstanceOfSatisfying(ErrorResponseException.class,
                        e -> assertThat(e.getStatusCode().value()).isEqualTo(404));
        assertThat(sent).isEmpty();
    }

    @Test
    void theExecutorStaysWithinFiveStatements() {
        var semester = calendar.semesterOn(CuratorFixture.TODAY).orElseThrow();
        var info = catalog.group(fixture.group.getId()).orElseThrow();
        long absences = StatementCounter.count(() -> executor.execute(absences(null), info, semester.id(), id -> true));
        QueryDsl grades = new QueryDsl(QueryMetric.AVERAGE_GRADE, new QueryDsl.Scope(info.id(), null, null),
                new QueryDsl.Period(semester.startsOn(), semester.endsOn()), null, null, QueryGroupBy.STUDENT,
                QueryOrder.DESC, 100);
        long averages = StatementCounter.count(() -> executor.execute(grades, info, semester.id(), id -> true));

        assertThat(absences).isLessThanOrEqualTo(5);
        assertThat(averages).isLessThanOrEqualTo(5);
    }
}
