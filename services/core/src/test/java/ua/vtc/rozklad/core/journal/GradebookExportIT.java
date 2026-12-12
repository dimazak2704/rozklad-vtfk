package ua.vtc.rozklad.core.journal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.containsString;
import static org.hamcrest.Matchers.startsWith;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import jakarta.persistence.EntityManager;
import jakarta.persistence.EntityManagerFactory;
import java.io.ByteArrayInputStream;
import java.sql.Timestamp;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import org.apache.poi.ss.usermodel.CellType;
import org.apache.poi.xssf.usermodel.XSSFSheet;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;
import org.apache.poi.xwpf.extractor.XWPFWordExtractor;
import org.apache.poi.xwpf.usermodel.XWPFDocument;
import org.hibernate.SessionFactory;
import org.hibernate.stat.Statistics;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpHeaders;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.JwtRequestPostProcessor;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.context.WebApplicationContext;
import ua.vtc.rozklad.core.catalog.ApiTestSupport;
import ua.vtc.rozklad.core.catalog.Discipline;
import ua.vtc.rozklad.core.shared.domain.Ids;
import ua.vtc.rozklad.core.support.CoreIntegrationTest;
import ua.vtc.rozklad.core.support.TestClock;
import ua.vtc.rozklad.core.support.TestJwts;

/**
 * The gradebook exports over HTTP on PostgreSQL (J-07): who may download what (one gradebook: whoever may read it;
 * the group workbook: owner its own disciplines, curator and admin all), the ETag with 304, the files reopened, and
 * the statement budget: one gradebook costs its read plus the semester's title, a group its list plus a read per
 * gradebook, whatever the number of students and columns.
 */
@CoreIntegrationTest
class GradebookExportIT {

    /** The gradebook read's budget ({@code GradebookReadIT.READ_BUDGET}). */
    private static final long READ_BUDGET = 12;
    /** One gradebook: the read and the semester's title. */
    private static final long GRADEBOOK_BUDGET = READ_BUDGET + 1;
    /**
     * A group: the semester and the group (404s), then the group's list ({@code ofGroup}: the group, the semester,
     * the list, the teachers, the member counts), then a read per gradebook.
     */
    private static final long GROUP_OVERHEAD = 7;
    private static final LocalDate THURSDAY = LocalDate.of(2026, 11, 19);
    private static final JwtRequestPostProcessor STUDENT = TestJwts.user(
            UUID.fromString("a0000000-0000-4000-8000-0000000000d7"), "student-export", "STUDENT");
    private static final String XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

    @Autowired
    private WebApplicationContext context;

    @Autowired
    private TransactionTemplate transaction;

    @Autowired
    private EntityManager entityManager;

    @Autowired
    private EntityManagerFactory entityManagerFactory;

    @Autowired
    private JdbcTemplate jdbc;

    @Autowired
    private TestClock clock;

    private MockMvc mvc;
    private boolean statisticsWereOn;
    private JournalFixture fixture;
    private UUID english;
    private List<UUID> students;

    @BeforeEach
    void groupWithTwoGradebooks() {
        clock.stopAt(JournalFixture.NOW);
        mvc = ApiTestSupport.mockMvc(context);
        fixture = new JournalFixture(transaction, entityManager, jdbc).create();
        students = fixture.students(3, fixture.semester.getStartsOn());
        JournalColumn pair = fixture.lesson(THURSDAY, 1, 0, fixture.owner, null);
        Timestamp now = Timestamp.from(JournalFixture.NOW);
        jdbc.update("""
                INSERT INTO journal_entry (id, gradebook_id, column_id, student_id, grade, updated_by, created_at,
                                           updated_at, version)
                VALUES (?, ?, ?, ?, 11, 'Кренцін М.Д.', ?, ?, 0)""", Ids.newId(), fixture.gradebookId, pair.getId(),
                students.getFirst(), now, now);
        jdbc.update("INSERT INTO lesson_log (id, gradebook_id, column_id, topic, version, created_at, updated_at, "
                + "updated_by) VALUES (?, ?, ?, 'Діаграми класів', 0, ?, ?, 'Кренцін М.Д.')", Ids.newId(),
                fixture.gradebookId, pair.getId(), now, now);
        // англійську веде Погосян; Кренцін у ній лише бачить журнал (D-F2), Непийвода замінює пару в СТП
        Discipline discipline = fixture.schedule.discipline("Англ", "Англійська мова");
        fixture.schedule.load(fixture.semester, fixture.group, discipline, 64, fixture.stranger);
        english = fixture.gradebook(discipline);
        fixture.lesson(THURSDAY, 2, 0, fixture.substitute, UUID.randomUUID());
    }

    @AfterEach
    void cleanUp() {
        clock.reset();
        fixture.cleanUp();
    }

    @Test
    void theOwnerDownloadsTheGradebookAsXlsxWithinTheBudgetAndGets304Afterwards() throws Exception {
        Statistics statistics = statistics();
        MvcResult result;
        try {
            result = mvc.perform(get("/api/me/journal/gradebooks/{id}/export.xlsx", fixture.gradebookId)
                            .with(fixture.ownerJwt()))
                    .andExpect(status().isOk())
                    .andExpect(header().string(HttpHeaders.CONTENT_TYPE, XLSX))
                    .andExpect(header().string(HttpHeaders.CONTENT_DISPOSITION, containsString("attachment")))
                    .andExpect(header().string(HttpHeaders.CONTENT_DISPOSITION,
                            containsString("filename*=UTF-8''4%D0%9A%D0%861%20%D0%A1%D0%A2%D0%9F.xlsx")))
                    .andExpect(header().string(HttpHeaders.ETAG, startsWith("\"r")))
                    .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-cache, private"))
                    .andReturn();
            assertThat(statistics.getPrepareStatementCount()).isLessThanOrEqualTo(GRADEBOOK_BUDGET);
        } finally {
            statistics.setStatisticsEnabled(statisticsWereOn);
        }
        try (XSSFWorkbook workbook = new XSSFWorkbook(new ByteArrayInputStream(
                result.getResponse().getContentAsByteArray()))) {
            XSSFSheet sheet = workbook.getSheet("СТП");
            assertThat(sheet.getPaneInformation().isFreezePane()).isTrue();
            assertThat(sheet.getRow(2).getCell(2).getStringCellValue()).isEqualTo("п.1");
            assertThat(sheet.getRow(2).getCell(2).getCellComment().getString().getString())
                    .isEqualTo("Тема: Діаграми класів");
            // рядки йдуть за абеткою: Тестенко1 — третій студент, рядок 6 аркуша
            assertThat(sheet.getRow(5).getCell(1).getStringCellValue()).isEqualTo("Тестенко1 Олег");
            assertThat(sheet.getRow(5).getCell(2).getCellType()).isEqualTo(CellType.NUMERIC);
            assertThat(sheet.getRow(5).getCell(2).getNumericCellValue()).isEqualTo(11.0);
            assertThat(sheet.getRow(3).getCell(2).getCellType()).isEqualTo(CellType.BLANK);
            assertThat(workbook.getSheet("Умовні позначення")).isNotNull();
        }

        String etag = result.getResponse().getHeader(HttpHeaders.ETAG);
        mvc.perform(get("/api/me/journal/gradebooks/{id}/export.xlsx", fixture.gradebookId)
                        .with(fixture.ownerJwt()).header(HttpHeaders.IF_NONE_MATCH, etag))
                .andExpect(status().isNotModified())
                .andExpect(header().string(HttpHeaders.ETAG, etag))
                .andExpect(content().bytes(new byte[0]));
        jdbc.update("UPDATE gradebook SET revision = revision + 1 WHERE id = ?", fixture.gradebookId);
        mvc.perform(get("/api/me/journal/gradebooks/{id}/export.xlsx", fixture.gradebookId)
                        .with(fixture.ownerJwt()).header(HttpHeaders.IF_NONE_MATCH, etag))
                .andExpect(status().isOk());
    }

    @Test
    void theArchivalDocxOpensAndEveryReaderMayDownloadIt() throws Exception {
        MvcResult result = mvc.perform(get("/api/me/journal/gradebooks/{id}/export.docx", fixture.gradebookId)
                        .with(fixture.curatorJwt()))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CONTENT_TYPE,
                        "application/vnd.openxmlformats-officedocument.wordprocessingml.document"))
                .andReturn();
        try (XWPFDocument docx = new XWPFDocument(new ByteArrayInputStream(
                result.getResponse().getContentAsByteArray()));
             XWPFWordExtractor text = new XWPFWordExtractor(docx)) {
            assertThat(text.getText()).contains("ЖУРНАЛ ОБЛІКУ НАВЧАЛЬНИХ ЗАНЯТЬ", "Сучасні технології проєктування",
                    "Діаграми класів", "Тестенко1 Олег");
        }
        download("/api/me/journal/gradebooks/{id}/export.docx", fixture.gradebookId, TestJwts.admin())
                .andExpect(status().isOk());
        // Кренцін читає англійську як VIEWER — отже, може й вивантажити її
        download("/api/me/journal/gradebooks/{id}/export.xlsx", english, fixture.ownerJwt())
                .andExpect(status().isOk());
    }

    @Test
    void strangersStudentsAndUnknownGradebooksGetNothing() throws Exception {
        // Прокопчук не викладає в групі: ні власник, ні глядач
        download("/api/me/journal/gradebooks/{id}/export.xlsx", fixture.gradebookId, fixture.scheduledJwt())
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("JOURNAL_NOT_OWNER"));
        download("/api/me/journal/gradebooks/{id}/export.docx", UUID.randomUUID(), fixture.ownerJwt())
                .andExpect(status().isNotFound());
        download("/api/me/journal/gradebooks/{id}/export.pdf", fixture.gradebookId, STUDENT)
                .andExpect(status().isForbidden());
    }

    @Test
    void theCuratorAndTheAdminGetEveryDisciplineOfTheGroupWithinTheBudget() throws Exception {
        Statistics statistics = statistics();
        MvcResult result;
        try {
            result = group(fixture.curatorJwt(), fixture.semester.getId())
                    .andExpect(status().isOk())
                    .andExpect(header().string(HttpHeaders.CONTENT_TYPE, XLSX))
                    .andExpect(header().string(HttpHeaders.ETAG, startsWith("\"g-")))
                    .andReturn();
            assertThat(statistics.getPrepareStatementCount())
                    .isLessThanOrEqualTo(GROUP_OVERHEAD + 2 * READ_BUDGET);
        } finally {
            statistics.setStatisticsEnabled(statisticsWereOn);
        }
        assertThat(sheetNames(result)).containsExactly("Англ", "СТП", "Умовні позначення");
        assertThat(sheetNames(group(TestJwts.admin(), fixture.semester.getId()).andExpect(status().isOk())
                .andReturn())).containsExactly("Англ", "СТП", "Умовні позначення");

        String etag = result.getResponse().getHeader(HttpHeaders.ETAG);
        mvc.perform(get("/api/me/journal/groups/{groupId}/export.xlsx", fixture.group.getId())
                        .param("semesterId", fixture.semester.getId().toString())
                        .with(fixture.curatorJwt()).header(HttpHeaders.IF_NONE_MATCH, etag))
                .andExpect(status().isNotModified());
        jdbc.update("UPDATE gradebook SET revision = revision + 1 WHERE id = ?", english);
        mvc.perform(get("/api/me/journal/groups/{groupId}/export.xlsx", fixture.group.getId())
                        .param("semesterId", fixture.semester.getId().toString())
                        .with(fixture.curatorJwt()).header(HttpHeaders.IF_NONE_MATCH, etag))
                .andExpect(status().isOk());
    }

    @Test
    void anOwnerGetsOnlyTheOwnDisciplinesAndOthersAreRefused() throws Exception {
        assertThat(sheetNames(group(fixture.ownerJwt(), fixture.semester.getId()).andExpect(status().isOk())
                .andReturn())).containsExactly("СТП", "Умовні позначення");
        assertThat(sheetNames(group(fixture.strangerJwt(), fixture.semester.getId()).andExpect(status().isOk())
                .andReturn())).containsExactly("Англ", "Умовні позначення");
        // лише заміна в СТП: власних журналів у групі немає
        group(fixture.substituteJwt(), fixture.semester.getId())
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("JOURNAL_NOT_OWNER"))
                .andExpect(jsonPath("$.detail", containsString("власних дисциплін")));
        group(fixture.scheduledJwt(), fixture.semester.getId())
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("JOURNAL_NOT_OWNER"));
        group(STUDENT, fixture.semester.getId()).andExpect(status().isForbidden());
    }

    @Test
    void unknownGroupsSemestersAndEmptyGroupsAre404() throws Exception {
        mvc.perform(get("/api/me/journal/groups/{groupId}/export.xlsx", UUID.randomUUID())
                        .with(TestJwts.admin()))
                .andExpect(status().isNotFound());
        group(TestJwts.admin(), UUID.randomUUID()).andExpect(status().isNotFound());
        jdbc.update("DELETE FROM journal_entry WHERE gradebook_id IN (SELECT id FROM gradebook WHERE group_id = ?)",
                fixture.group.getId());
        jdbc.update("DELETE FROM journal_column WHERE gradebook_id IN (SELECT id FROM gradebook WHERE group_id = ?)",
                fixture.group.getId());
        jdbc.update("DELETE FROM gradebook WHERE group_id = ?", fixture.group.getId());
        group(TestJwts.admin(), fixture.semester.getId())
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.code").value("GRADEBOOKS_NOT_FOUND"));
    }

    private ResultActions download(String path, UUID id, JwtRequestPostProcessor jwt) throws Exception {
        return mvc.perform(get(path, id).with(jwt));
    }

    private ResultActions group(JwtRequestPostProcessor jwt, UUID semesterId) throws Exception {
        return mvc.perform(get("/api/me/journal/groups/{groupId}/export.xlsx", fixture.group.getId())
                .param("semesterId", semesterId.toString()).with(jwt));
    }

    private Statistics statistics() {
        Statistics statistics = entityManagerFactory.unwrap(SessionFactory.class).getStatistics();
        statisticsWereOn = statistics.isStatisticsEnabled();
        statistics.setStatisticsEnabled(true);
        statistics.clear();
        return statistics;
    }

    private static List<String> sheetNames(MvcResult result) throws Exception {
        try (XSSFWorkbook workbook = new XSSFWorkbook(new ByteArrayInputStream(
                result.getResponse().getContentAsByteArray()))) {
            List<String> names = new ArrayList<>();
            workbook.forEach(sheet -> names.add(sheet.getSheetName()));
            return names;
        }
    }
}
