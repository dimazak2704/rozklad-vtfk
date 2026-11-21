package ua.vtc.rozklad.core.reports.internal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;
import static ua.vtc.rozklad.core.catalog.ApiTestSupport.id;

import jakarta.persistence.EntityManagerFactory;
import java.io.ByteArrayInputStream;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.apache.poi.ss.usermodel.Row;
import org.apache.poi.ss.usermodel.Sheet;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;
import org.apache.poi.xwpf.extractor.XWPFWordExtractor;
import org.apache.poi.xwpf.usermodel.XWPFDocument;
import org.hibernate.SessionFactory;
import org.hibernate.stat.Statistics;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.test.web.servlet.request.RequestPostProcessor;
import org.springframework.web.ErrorResponseException;
import org.springframework.web.context.WebApplicationContext;
import ua.vtc.rozklad.core.catalog.ApiTestSupport;
import ua.vtc.rozklad.core.reports.ReportChannel;
import ua.vtc.rozklad.core.reports.ReportContext;
import ua.vtc.rozklad.core.reports.ReportFormat;
import ua.vtc.rozklad.core.reports.ReportJob;
import ua.vtc.rozklad.core.reports.ReportJobStatus;
import ua.vtc.rozklad.core.reports.ReportParams;
import ua.vtc.rozklad.core.reports.ReportTarget;
import ua.vtc.rozklad.core.shared.security.CurrentUser;
import ua.vtc.rozklad.core.support.CoreIntegrationTest;
import ua.vtc.rozklad.core.support.TestClock;
import ua.vtc.rozklad.core.support.TestJwts;

/**
 * The reports module against PostgreSQL: the group roster through the admin and the curator families, the stored
 * job (jsonb params, bytea file), ownership and access on reads, a background job to DONE, the page cache,
 * retention, the watchdog, the signatories with their version, and the SQL budgets of the reads. Names are
 * generated. PDF needs notification and is covered by {@code PdfClientTest} and {@code DocumentJobServiceTest}.
 */
@CoreIntegrationTest
class DocumentJobIT {

    private static final Instant NOW = Instant.parse("2026-11-20T08:00:00Z");
    private static final UUID OTHER_TEACHER_ACCOUNT = TestJwts.NEPYIVODA_ID;

    @Autowired
    private WebApplicationContext context;

    @Autowired
    private JdbcTemplate jdbc;

    @Autowired
    private TestClock clock;

    @Autowired
    private DocumentStore store;

    @Autowired
    private DocumentJobService jobs;

    @Autowired
    private ReportCatalogService catalog;

    @Autowired
    private EntityManagerFactory entityManagerFactory;

    @Autowired
    private ReportAccess access;

    private MockMvc mvc;
    private UUID ki1;
    private UUID ki2;

    @BeforeEach
    void data() throws Exception {
        clock.stopAt(NOW);
        clean();
        mvc = ApiTestSupport.mockMvc(context);
        create("/api/admin/specialties", "{\"letters\":\"КІ\",\"name\":\"Комп’ютерна інженерія\"}");
        UUID curator = id(create("/api/admin/teachers",
                "{\"lastName\":\"Гнатюк\",\"firstName\":\"Марта\",\"middleName\":\"Іванівна\",\"shortName\":\"Гнатюк М.І.\"}")
                .andReturn());
        UUID other = id(create("/api/admin/teachers", "{\"lastName\":\"Сидорук\",\"shortName\":\"Сидорук О.В.\"}")
                .andReturn());
        jdbc.update("UPDATE teacher SET account_id = ? WHERE id = ?", TestJwts.KRENTSIN_ID, curator);
        jdbc.update("UPDATE teacher SET account_id = ? WHERE id = ?", OTHER_TEACHER_ACCOUNT, other);
        ki1 = id(create("/api/admin/groups", "{\"code\":\"4КІ1\",\"curatorTeacherId\":\"" + curator + "\"}")
                .andReturn());
        ki2 = id(create("/api/admin/groups", "{\"code\":\"4КІ2\",\"curatorTeacherId\":\"" + other + "\"}")
                .andReturn());
        for (String[] name : List.of(new String[] {"Ярошенко", "Богдана"}, new String[] {"Бондарчук", "Ілля"},
                new String[] {"Мельничук", "Софія"})) {
            create("/api/admin/groups/" + ki1 + "/students", """
                    {"lastName":"%s","firstName":"%s","enrolledOn":"2026-09-01"}""".formatted(name[0], name[1]))
                    .andExpect(status().isCreated());
        }
    }

    @AfterEach
    void cleanUp() {
        clock.reset();
        clean();
    }

    @Test
    void theAdminDownloadsTheRosterAndTheJobKeepsTheFile() throws Exception {
        MvcResult result = mvc.perform(post("/api/admin/reports/group-roster").param("format", "xlsx")
                        .with(TestJwts.admin()).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"groupId\":\"" + ki1 + "\"}"))
                .andExpect(status().isOk())
                .andExpect(header().string("Content-Type", ReportFormat.XLSX.mediaType()))
                .andReturn();
        byte[] xlsx = result.getResponse().getContentAsByteArray();
        UUID job = UUID.fromString(result.getResponse().getHeader("X-Report-Job-Id"));

        assertThat(names(xlsx)).containsExactly("Бондарчук Ілля", "Мельничук Софія", "Ярошенко Богдана");
        assertThat(jdbc.queryForObject("SELECT params::text FROM report_job WHERE id = ?", String.class, job))
                .isEqualTo("{\"date\": \"2026-11-20\", \"groupId\": \"" + ki1 + "\"}");
        assertThat(jdbc.queryForObject("SELECT expires_at FROM report_job WHERE id = ?", java.sql.Timestamp.class,
                job).toInstant()).isEqualTo(NOW.plus(Duration.ofDays(7)));

        long statements = statements(() -> mvc.perform(get("/api/admin/reports/jobs/{id}", job)
                        .with(TestJwts.admin()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("DONE"))
                .andExpect(jsonPath("$.format").value("xlsx"))
                .andExpect(jsonPath("$.title").value("Список групи"))
                .andExpect(jsonPath("$.fileName").value("Список групи 4КІ1 на 20.11.2026.xlsx"))
                .andExpect(jsonPath("$.sizeBytes").value(xlsx.length))
                .andExpect(jsonPath("$.dataRevision").isNotEmpty()));
        assertThat(statements).as("job status: the view only").isLessThanOrEqualTo(1);

        long fileStatements = statements(() -> mvc.perform(get("/api/admin/reports/jobs/{id}/file", job)
                        .with(TestJwts.admin()))
                .andExpect(status().isOk())
                .andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(result2 -> assertThat(result2.getResponse().getContentAsByteArray()).isEqualTo(xlsx)));
        assertThat(fileStatements).as("download: view + bytes").isLessThanOrEqualTo(2);

        long catalogStatements = statements(() -> mvc.perform(get("/api/admin/reports/catalog")
                .with(TestJwts.admin())).andExpect(jsonPath("$[?(@.kind == 'group-roster')]").exists()));
        assertThat(catalogStatements).isZero();
    }

    @Test
    void aCuratorGetsOwnGroupOnlyAndJobsStayWithTheirRequester() throws Exception {
        MvcResult own = roster("/api/me/reports", ki1, TestJwts.teacher()).andExpect(status().isOk()).andReturn();
        UUID job = UUID.fromString(own.getResponse().getHeader("X-Report-Job-Id"));
        try (XWPFDocument docx = new XWPFDocument(new ByteArrayInputStream(own.getResponse().getContentAsByteArray()));
             XWPFWordExtractor text = new XWPFWordExtractor(docx)) {
            assertThat(text.getText()).contains("СПИСОК СТУДЕНТІВ ГРУПИ 4КІ1", "Гнатюк Марта Іванівна",
                    "Куратор групи", "Гнатюк М.І.");
        }

        roster("/api/me/reports", ki2, TestJwts.teacher()).andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value(ReportProblems.FORBIDDEN));
        roster("/api/me/reports", UUID.randomUUID(), TestJwts.teacher()).andExpect(status().isNotFound());
        mvc.perform(get("/api/me/reports/jobs/{id}", job).with(other())).andExpect(status().isNotFound())
                .andExpect(jsonPath("$.code").value(ReportProblems.JOB_NOT_FOUND));
        mvc.perform(get("/api/admin/reports/jobs/{id}/file", job).with(TestJwts.admin()))
                .andExpect(status().isNotFound());

        // кураторство передано іншому: старий документ групи більше не віддається
        jdbc.update("UPDATE student_group SET curator_teacher_id = (SELECT id FROM teacher WHERE account_id = ?)"
                + " WHERE id = ?", OTHER_TEACHER_ACCOUNT, ki1);
        mvc.perform(get("/api/me/reports/jobs/{id}/file", job).with(TestJwts.teacher()))
                .andExpect(status().isNotFound());
    }

    @Test
    void requestsAreValidated() throws Exception {
        mvc.perform(post("/api/admin/reports/group-roster").param("format", "odt").with(TestJwts.admin())
                        .contentType(MediaType.APPLICATION_JSON).content("{\"groupId\":\"" + ki1 + "\"}"))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.errors[0].field").value("format"));
        mvc.perform(post("/api/admin/reports/group-roster").param("format", "docx").with(TestJwts.admin())
                        .contentType(MediaType.APPLICATION_JSON).content("{\"date\":\"20.11.2026\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("date"))
                .andExpect(jsonPath("$.errors[1].field").value("groupId"));
        mvc.perform(post("/api/admin/reports/no-such-report").param("format", "docx").with(TestJwts.admin()))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.code").value(ReportProblems.KIND_NOT_FOUND));
        mvc.perform(post("/api/student/me/documents/group-roster").param("format", "docx")
                        .with(TestJwts.user(UUID.randomUUID(), "student1", "STUDENT")))
                .andExpect(status().isNotFound());
        assertThat(jdbc.queryForObject("SELECT count(*) FROM report_job", Long.class)).isZero();
    }

    @Test
    void theStudentChannelResolvesTheLinkedStudentAndRefusesAnUnlinkedAccount() {
        UUID account = UUID.fromString("a0000000-0000-4000-8000-000000000101");
        UUID student = jdbc.queryForObject("SELECT id FROM student WHERE last_name = 'Ярошенко'", UUID.class);
        jdbc.update("UPDATE student SET account_id = ? WHERE id = ?", account, student);

        assertThat(access.requireStudentId(new CurrentUser(account, "student1", Set.of("STUDENT"))))
                .isEqualTo(student);
        CurrentUser unlinked = new CurrentUser(UUID.randomUUID(), "student9", Set.of("STUDENT"));
        assertThatThrownBy(() -> access.requireStudentId(unlinked))
                .isInstanceOfSatisfying(ErrorResponseException.class, problem ->
                        assertThat(problem.getBody().getProperties())
                                .containsEntry("code", ReportProblems.NOT_LINKED));
    }

    @Test
    void aBackgroundJobRunsToDoneAndItsPagesAreCachedUntilRetention() {
        UUID id = store.save(ReportJob.pending(GroupRosterBuilder.KIND, ReportFormat.DOCX, adminContext(),
                ReportTarget.group(ki1), rosterParams(), NOW.plus(Duration.ofDays(7)))).getId();

        jobs.run(id);

        assertThat(store.view(id)).hasValueSatisfying(job -> {
            assertThat(job.status()).isEqualTo(ReportJobStatus.DONE);
            assertThat(job.startedAt()).isEqualTo(NOW);
            assertThat(job.fileName()).isEqualTo("Список групи 4КІ1 на 20.11.2026.docx");
            assertThat(job.hasSource()).isFalse();
        });
        assertThat(store.previewSource(id)).isEqualTo(store.file(id));

        store.savePage(id, 1, new byte[] {1}, 2);
        store.savePage(id, 1, new byte[] {9}, 2);
        assertThat(store.page(id, 1)).hasValueSatisfying(png -> assertThat(png).containsExactly(1));
        assertThat(store.view(id).orElseThrow().pageCount()).isEqualTo(2);

        clock.stopAt(NOW.plus(Duration.ofDays(6)));
        assertThat(store.deleteExpired()).isZero();
        clock.stopAt(NOW.plus(Duration.ofDays(7)).plusSeconds(1));
        assertThat(store.deleteExpired()).isEqualTo(1);
        assertThat(store.view(id)).isEmpty();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM report_job_page", Long.class)).isZero();
    }

    @Test
    void aJobLeftByAPreviousProcessIsFailedAndNeverRunsLater() {
        UUID id = store.save(ReportJob.pending(GroupRosterBuilder.KIND, ReportFormat.DOCX, adminContext(),
                ReportTarget.group(ki1), rosterParams(), NOW.plus(Duration.ofDays(7)))).getId();
        UUID fresh = store.save(ReportJob.pending(GroupRosterBuilder.KIND, ReportFormat.DOCX, adminContext(),
                ReportTarget.group(ki1), rosterParams(), NOW.plus(Duration.ofDays(7)))).getId();
        jdbc.update("UPDATE report_job SET created_at = ? WHERE id = ?",
                java.sql.Timestamp.from(NOW.minus(Duration.ofHours(1))), id);

        jobs.failStale();
        jobs.run(id);

        assertThat(store.view(id).orElseThrow().status()).isEqualTo(ReportJobStatus.FAILED);
        assertThat(store.view(id).orElseThrow().errorCode()).isEqualTo(ReportProblems.INTERRUPTED);
        assertThat(store.view(fresh).orElseThrow().status()).isEqualTo(ReportJobStatus.PENDING);
    }

    @Test
    void signatoriesAreVersionedAndPrintedAfterTheCurator() throws Exception {
        String path = "/api/admin/reports/signatories/group-roster";
        mvc.perform(get(path).with(TestJwts.admin())).andExpect(status().isOk())
                .andExpect(jsonPath("$.version").doesNotExist())
                .andExpect(jsonPath("$.signatories").isEmpty());
        replace(path, "null", "[{\"title\":\"Заступник директора\",\"fullName\":\"Н. Тестова\"}]")
                .andExpect(status().isOk()).andExpect(jsonPath("$.version").value(0));
        replace(path, "null", "[]").andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value(ReportProblems.SIGNATORIES_CHANGED));
        replace(path, "0", "[{\"title\":\"Завідувач відділення\",\"fullName\":\"П. Тестовий\"},"
                + "{\"title\":\"Заступник директора\",\"fullName\":\"Н. Тестова\"}]")
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.version").value(1))
                .andExpect(jsonPath("$.signatories[0].title").value("Завідувач відділення"));
        replace(path, "0", "[]").andExpect(status().isConflict());
        replace("/api/admin/reports/signatories/no-such-report", "null", "[]").andExpect(status().isNotFound());

        MvcResult result = roster("/api/admin/reports", ki1, TestJwts.admin()).andExpect(status().isOk()).andReturn();
        try (XWPFDocument docx = new XWPFDocument(new ByteArrayInputStream(result.getResponse()
                .getContentAsByteArray()));
             XWPFWordExtractor text = new XWPFWordExtractor(docx)) {
            String all = text.getText();
            assertThat(all.indexOf("Куратор групи")).isLessThan(all.indexOf("Завідувач відділення"));
            assertThat(all.indexOf("Завідувач відділення")).isLessThan(all.indexOf("Заступник директора"));
        }
    }

    @Test
    void theCatalogHasTheRoster() {
        assertThat(catalog.availableIn(ReportChannel.STAFF)).anySatisfy(definition ->
                assertThat(definition.kind()).isEqualTo(GroupRosterBuilder.KIND));
        assertThat(catalog.availableIn(ReportChannel.STUDENT)).noneSatisfy(definition ->
                assertThat(definition.kind()).isEqualTo(GroupRosterBuilder.KIND));
    }

    private ResultActions roster(String base, UUID group, RequestPostProcessor user) throws Exception {
        return mvc.perform(post(base + "/group-roster").param("format", "docx").with(user)
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"groupId\":\"" + group + "\",\"date\":\"2026-11-20\"}"));
    }

    private ResultActions replace(String path, String version, String signatories) throws Exception {
        return mvc.perform(put(path).with(TestJwts.admin()).contentType(MediaType.APPLICATION_JSON)
                .content("{\"version\":" + version + ",\"signatories\":" + signatories + "}"));
    }

    private ResultActions create(String path, String json) throws Exception {
        return mvc.perform(post(path).with(TestJwts.admin()).contentType(MediaType.APPLICATION_JSON).content(json));
    }

    private static RequestPostProcessor other() {
        return TestJwts.user(OTHER_TEACHER_ACCOUNT, "nepyivoda", "TEACHER");
    }

    private ReportContext adminContext() {
        return new ReportContext(ReportChannel.ADMIN, TestJwts.ADMIN_ID, "admin", null, LocalDate.of(2026, 11, 20));
    }

    private ReportParams rosterParams() {
        return ReportParams.parse(catalog.find(GroupRosterBuilder.KIND).orElseThrow().params(),
                Map.of("groupId", ki1.toString(), "date", "2026-11-20"));
    }

    private static List<String> names(byte[] xlsx) throws Exception {
        List<String> names = new ArrayList<>();
        try (XSSFWorkbook workbook = new XSSFWorkbook(new ByteArrayInputStream(xlsx))) {
            Sheet sheet = workbook.getSheetAt(0);
            for (Row row : sheet) {
                if (row.getCell(1) != null && row.getCell(0) != null
                        && row.getCell(0).getCellType() == org.apache.poi.ss.usermodel.CellType.NUMERIC) {
                    names.add(row.getCell(1).getStringCellValue());
                }
            }
        }
        return names;
    }

    private long statements(ThrowingRunnable call) throws Exception {
        Statistics statistics = entityManagerFactory.unwrap(SessionFactory.class).getStatistics();
        boolean enabled = statistics.isStatisticsEnabled();
        statistics.setStatisticsEnabled(true);
        statistics.clear();
        try {
            call.run();
            return statistics.getPrepareStatementCount();
        } finally {
            statistics.setStatisticsEnabled(enabled);
        }
    }

    private void clean() {
        jdbc.execute("TRUNCATE report_job, report_signatory_set CASCADE");
        jdbc.execute("TRUNCATE student CASCADE");
        ApiTestSupport.cleanDatabase(jdbc);
    }

    @FunctionalInterface
    private interface ThrowingRunnable {
        void run() throws Exception;
    }
}
