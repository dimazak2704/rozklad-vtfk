package ua.vtc.rozklad.core.reports;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.containsString;
import static org.hamcrest.Matchers.hasSize;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import jakarta.persistence.EntityManager;
import java.io.ByteArrayInputStream;
import java.sql.Timestamp;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import org.apache.poi.ss.usermodel.DataFormatter;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;
import org.apache.poi.xwpf.extractor.XWPFWordExtractor;
import org.apache.poi.xwpf.usermodel.XWPFDocument;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.context.WebApplicationContext;
import ua.vtc.rozklad.core.catalog.ApiTestSupport;
import ua.vtc.rozklad.core.catalog.Department;
import ua.vtc.rozklad.core.curator.CuratorFixture;
import ua.vtc.rozklad.core.journal.JournalColumn;
import ua.vtc.rozklad.core.journal.JournalColumn.LessonLink;
import ua.vtc.rozklad.core.support.CoreIntegrationTest;
import ua.vtc.rozklad.core.support.StatementCounter;
import ua.vtc.rozklad.core.support.TestClock;
import ua.vtc.rozklad.core.support.TestJwts;
import ua.vtc.rozklad.contracts.LessonKind;
import ua.vtc.rozklad.core.timetable.LessonOrigin;

/**
 * D-01 attendance reports over HTTP on generated students: the journal's counting rules as the report shows them
 * (a cancelled pair and «в» are not counted, a pair held in two columns counts once, a subgroup pair only for its
 * students), excused hours from the mark and from a curator's excuse, who may read which group, the period
 * validation, the XLSX and DOCX downloads, the department report as a background job and the SQL budget.
 */
@CoreIntegrationTest
class AbsenceReportIT {

    /**
     * Statements of {@code GET /api/me/reports/absences} for a curator, each a distinct read: the access check
     * (teacher by account; the group and its subgroups), then the report (the group and its subgroups again, the
     * curator, the members, the absences, the hours of a pair, the excuses, the disciplines). Fixed whatever the size
     * of the group or the number of pairs. ROADMAP 3-4a asked for ≤ 4, which the read APIs it names cannot give
     * (the access check alone is 3); see the lane handoff.
     */
    private static final long JSON_BUDGET = 11;
    private static final LocalDate OCT_1 = LocalDate.of(2026, 10, 1);
    private static final UUID EXCUSED_MARK = UUID.fromString("b1000000-0000-4000-8000-0000000000e1");
    private static final UUID LATE = UUID.fromString("b1000000-0000-4000-8000-000000000002");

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

    private MockMvc mvc;
    private CuratorFixture fixture;

    @BeforeEach
    void group() {
        clock.stopAt(CuratorFixture.NOW);
        mvc = ApiTestSupport.mockMvc(context);
        fixture = new CuratorFixture(transaction, entityManager, jdbc).create();
        Timestamp now = Timestamp.from(CuratorFixture.NOW);
        jdbc.update("""
                INSERT INTO journal_mark (id, scope, code, meaning, absence, average_mode, color_token, builtin,
                                          position, created_at, updated_at, excused)
                VALUES (?, 'COLLEGE', 'нп', 'Відсутній з поважної причини', true, 'IGNORE', 'cancel', false, 40,
                        ?, ?, true)""", EXCUSED_MARK, now, now);
    }

    @AfterEach
    void cleanUp() {
        clock.reset();
        jdbc.execute("TRUNCATE report_job CASCADE");
        jdbc.update("DELETE FROM journal_entry WHERE mark_id = ?", EXCUSED_MARK);
        jdbc.update("DELETE FROM journal_mark WHERE id = ?", EXCUSED_MARK);
        fixture.cleanUp();
    }

    @Test
    void theReportCountsByTheJournalRulesAndSplitsExcusedHours() throws Exception {
        List<UUID> students = fixture.students(fixture.group, 4);
        UUID first = students.get(0);   // «Тестенко1»
        UUID second = students.get(1);  // «Прикладний1»
        UUID third = students.get(2);   // «Зразкова1»
        UUID fourth = students.get(3);  // «Вигадан1»: лише запізнення й скасована пара
        fixture.absent(fixture.stpBook, first, LocalDate.of(2026, 10, 5), 1);                // 2 год
        fixture.absent(fixture.ndksBook, first, LocalDate.of(2026, 10, 6), 2);               // 2 год
        // та сама пара у двох стовпцях (заміна в підгрупі): рахується один раз
        UUID whole = fixture.lesson(fixture.stpBook, LocalDate.of(2026, 10, 7), 3);
        UUID substitute = subgroupLesson(fixture.stpBook, LocalDate.of(2026, 10, 7), 3, 1);
        fixture.cell(whole, second, null, CuratorFixture.ABSENT);
        fixture.cell(substitute, second, null, CuratorFixture.ABSENT);
        // пара першої підгрупи: «н» лише в студента цієї підгрупи, інших не зачіпає
        fixture.cell(subgroupLesson(fixture.ndksBook, LocalDate.of(2026, 10, 8), 1, 1), second, null,
                CuratorFixture.ABSENT);
        // поважна за позначкою і поважна за довідкою
        fixture.cell(fixture.lesson(fixture.stpBook, LocalDate.of(2026, 10, 12), 2), third, null, EXCUSED_MARK);
        fixture.absent(fixture.ndksBook, third, LocalDate.of(2026, 10, 13), 1);
        excuse(third, "2026-10-13", "2026-10-14");
        // не рахуються: запізнення і скасована (вилучена з розкладу) пара
        fixture.cell(fixture.lesson(fixture.stpBook, LocalDate.of(2026, 10, 19), 1), fourth, null, LATE);
        UUID cancelled = fixture.lesson(fixture.ndksBook, LocalDate.of(2026, 10, 20), 1);
        fixture.cell(cancelled, fourth, null, CuratorFixture.ABSENT);
        jdbc.update("UPDATE journal_column SET state = 'ORPHANED' WHERE id = ?", cancelled);
        // поза місяцем
        fixture.absent(fixture.stpBook, first, LocalDate.of(2026, 11, 2), 1);

        mvc.perform(get("/api/me/reports/absences").with(fixture.curatorJwt())
                        .param("groupId", fixture.group.getId().toString()).param("from", "2026-10-01"))
                .andExpect(status().isOk())
                .andExpect(header().string("Cache-Control", containsString("no-store")))
                .andExpect(jsonPath("$.group.code").value("4КІ1"))
                .andExpect(jsonPath("$.curator.shortName").value("Кренцін М.Д."))
                .andExpect(jsonPath("$.from").value("2026-10-01"))
                .andExpect(jsonPath("$.to").value("2026-10-31"))
                .andExpect(jsonPath("$.today").value("2026-11-20"))
                .andExpect(jsonPath("$.month").value(true))
                .andExpect(jsonPath("$.disciplines", hasSize(2)))
                .andExpect(jsonPath("$.students", hasSize(4)))
                .andExpect(jsonPath("$.students[?(@.student.id == '%s')].hours.total".formatted(first)).value(4))
                .andExpect(jsonPath("$.students[?(@.student.id == '%s')].hours.excused".formatted(first)).value(0))
                .andExpect(jsonPath("$.students[?(@.student.id == '%s')].hours.total".formatted(second)).value(4))
                .andExpect(jsonPath("$.students[?(@.student.id == '%s')].hours.total".formatted(third)).value(4))
                .andExpect(jsonPath("$.students[?(@.student.id == '%s')].hours.excused".formatted(third)).value(4))
                .andExpect(jsonPath("$.students[?(@.student.id == '%s')].hours.unexcused".formatted(third))
                        .value(0))
                .andExpect(jsonPath("$.students[?(@.student.id == '%s')].hours.total".formatted(fourth)).value(0))
                .andExpect(jsonPath("$.totals.hours.total").value(12))
                .andExpect(jsonPath("$.totals.hours.excused").value(4))
                .andExpect(jsonPath("$.totals.hours.unexcused").value(8))
                .andExpect(jsonPath("$.totals.students").value(4))
                .andExpect(jsonPath("$.totals.studentsWithAbsences").value(3));
    }

    @Test
    void onlyTheCuratorOrAnAdminReadsTheGroup() throws Exception {
        String group = fixture.group.getId().toString();
        mvc.perform(get("/api/me/reports/absences").with(fixture.otherCuratorJwt()).param("groupId", group))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("REPORT_FORBIDDEN"));
        mvc.perform(get("/api/me/reports/absences").with(fixture.strangerJwt()).param("groupId", group))
                .andExpect(status().isForbidden());
        mvc.perform(get("/api/me/reports/absences").with(TestJwts.user(UUID.randomUUID(), "student1", "STUDENT"))
                        .param("groupId", group))
                .andExpect(status().isForbidden());
        mvc.perform(get("/api/me/reports/absences").with(fixture.curatorJwt())
                        .param("groupId", UUID.randomUUID().toString()))
                .andExpect(status().isNotFound());
        mvc.perform(get("/api/me/reports/absences").with(TestJwts.admin()).param("groupId", group))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.from").value("2026-11-01"))
                .andExpect(jsonPath("$.to").value("2026-11-30"));
        mvc.perform(get("/api/admin/reports/absences").with(TestJwts.admin()).param("groupId", group))
                .andExpect(status().isOk());
        mvc.perform(get("/api/admin/reports/absences").with(fixture.curatorJwt()).param("groupId", group))
                .andExpect(status().isForbidden());
    }

    @Test
    void aBadPeriodIsAFieldError() throws Exception {
        String group = fixture.group.getId().toString();
        mvc.perform(get("/api/me/reports/absences").with(fixture.curatorJwt()).param("groupId", group)
                        .param("from", "2026-10-31").param("to", "2026-10-01"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("to"));
        mvc.perform(get("/api/me/reports/absences").with(fixture.curatorJwt()).param("groupId", group)
                        .param("from", "жовтень"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("from"));
        mvc.perform(get("/api/me/reports/absences").with(fixture.curatorJwt()).param("groupId", group)
                        .param("from", "2025-01-01").param("to", "2026-10-01"))
                .andExpect(status().isBadRequest());
        mvc.perform(get("/api/me/reports/absences").with(fixture.curatorJwt()))
                .andExpect(status().isBadRequest());
        mvc.perform(post("/api/me/reports/group-absences").param("format", "xlsx").with(fixture.curatorJwt())
                        .contentType(MediaType.APPLICATION_JSON).content("""
                                {"groupId": "%s", "from": "2026-10-31", "to": "2026-10-01"}"""
                                .formatted(group)))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("to"));
    }

    @Test
    void theCuratorDownloadsTheOctoberReportInExcelAndWord() throws Exception {
        List<UUID> students = fixture.students(fixture.group, 2);
        fixture.absent(fixture.stpBook, students.get(0), LocalDate.of(2026, 10, 5), 1);
        String body = "{\"groupId\": \"%s\", \"from\": \"2026-10-01\"}".formatted(fixture.group.getId());

        MvcResult xlsx = mvc.perform(post("/api/me/reports/group-absences").param("format", "xlsx")
                        .with(fixture.curatorJwt()).contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isOk())
                .andExpect(header().string("Content-Type", ReportFormat.XLSX.mediaType()))
                .andExpect(header().exists("X-Report-Job-Id"))
                .andReturn();
        assertThat(xlsx.getResponse().getHeader("Content-Disposition"))
                .contains(java.net.URLEncoder.encode("Пропуски 4КІ1 за жовтень 2026 р.", "UTF-8")
                        .replace("+", "%20"));
        assertThat(cells(xlsx.getResponse().getContentAsByteArray()))
                .contains("ВІДОМІСТЬ ОБЛІКУ ПРОПУСКІВ ЗАНЯТЬ", "Тестенко1 Олег", "СТП", "Разом по групі");

        byte[] docx = mvc.perform(post("/api/me/reports/group-absences").param("format", "docx")
                        .with(fixture.curatorJwt()).contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isOk())
                .andReturn().getResponse().getContentAsByteArray();
        try (XWPFDocument document = new XWPFDocument(new ByteArrayInputStream(docx));
             XWPFWordExtractor text = new XWPFWordExtractor(document)) {
            assertThat(text.getText()).contains("групи 4КІ1 за жовтень 2026 р.", "Прикладний1 Марія",
                    "Кренцін М.Д.");
        }

        mvc.perform(post("/api/me/reports/group-absences").param("format", "xlsx")
                        .with(fixture.otherCuratorJwt()).contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isForbidden());
    }

    @Test
    void theDepartmentReportIsAnAdminBackgroundJob() throws Exception {
        UUID department = transaction.execute(status -> {
            Department created = new Department("Комп'ютерне відділення", "КВ");
            entityManager.persist(created);
            return created.getId();
        });
        jdbc.update("UPDATE specialty SET department_id = ? WHERE id = ?", department,
                fixture.group.getSpecialtyId());
        List<UUID> students = fixture.students(fixture.group, 2);
        fixture.absent(fixture.stpBook, students.get(0), LocalDate.of(2026, 10, 5), 1);

        mvc.perform(post("/api/me/reports/department-absences").param("format", "xlsx")
                        .with(fixture.curatorJwt()).contentType(MediaType.APPLICATION_JSON).content("{}"))
                .andExpect(status().isNotFound());
        MvcResult accepted = mvc.perform(post("/api/admin/reports/department-absences").param("format", "xlsx")
                        .with(TestJwts.admin()).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"month\": \"2026-10\"}"))
                .andExpect(status().isAccepted())
                .andReturn();
        String job = com.jayway.jsonpath.JsonPath.read(accepted.getResponse().getContentAsString(), "$.id");

        String state = "PENDING";
        for (int attempt = 0; attempt < 100 && !state.equals("DONE") && !state.equals("FAILED"); attempt++) {
            Thread.sleep(100);
            state = com.jayway.jsonpath.JsonPath.read(mvc.perform(get("/api/admin/reports/jobs/{id}", job)
                    .with(TestJwts.admin())).andReturn().getResponse().getContentAsString(), "$.status");
        }
        assertThat(state).isEqualTo("DONE");
        byte[] file = mvc.perform(get("/api/admin/reports/jobs/{id}/file", job).with(TestJwts.admin()))
                .andExpect(status().isOk())
                .andReturn().getResponse().getContentAsByteArray();
        assertThat(cells(file)).contains("ЗВЕДЕННЯ ПРОПУСКІВ ЗАНЯТЬ ЗА ВІДДІЛЕННЯМИ",
                "Відділення: Комп'ютерне відділення", "4КІ1", "Разом по коледжу", "Тестенко1 Олег");
    }

    @Test
    void theJsonReadStaysWithinItsBudgetWhateverTheSize() throws Exception {
        List<UUID> few = fixture.students(fixture.group, 3);
        absences(few, 2);
        long small = statements();

        List<UUID> many = fixture.students(fixture.group, 27);
        List<UUID> all = new ArrayList<>(few);
        all.addAll(many);
        absences(all, 20);
        excuse(all.getFirst(), "2026-10-01", "2026-10-03");
        long big = statements();

        assertThat(big).as("statements for 30 students × 40 pairs").isLessThanOrEqualTo(JSON_BUDGET)
                .isEqualTo(small);
    }

    private long statements() {
        return StatementCounter.count(() -> {
            try {
                mvc.perform(read()).andExpect(status().isOk());
            } catch (Exception e) {
                throw new IllegalStateException(e);
            }
        });
    }

    private MockHttpServletRequestBuilder read() {
        return get("/api/me/reports/absences").with(fixture.curatorJwt())
                .param("groupId", fixture.group.getId().toString()).param("from", "2026-10-01");
    }

    /** «н» of every student at {@code pairs} days of October in both gradebooks. */
    private void absences(List<UUID> students, int pairs) {
        for (int day = 0; day < pairs; day++) {
            LocalDate date = OCT_1.plusDays(day);
            for (UUID book : List.of(fixture.stpBook, fixture.ndksBook)) {
                UUID column = fixture.lesson(book, date, book.equals(fixture.stpBook) ? 1 : 2);
                for (UUID student : students) {
                    if (jdbc.queryForObject("SELECT count(*) FROM journal_entry WHERE column_id = ? AND student_id = ?",
                            Integer.class, column, student) == 0) {
                        fixture.cell(column, student, null, CuratorFixture.ABSENT);
                    }
                }
            }
        }
    }

    private UUID subgroupLesson(UUID gradebookId, LocalDate date, int pair, int subgroup) {
        return transaction.execute(status -> {
            JournalColumn column = JournalColumn.lesson(gradebookId, date, pair, subgroup,
                    new LessonLink(null, LessonOrigin.CHANGE, LessonKind.LECTURE, fixture.otherCurator.getId(),
                            false, null));
            entityManager.persist(column);
            return column.getId();
        });
    }

    private void excuse(UUID student, String from, String to) throws Exception {
        mvc.perform(post("/api/me/curator/groups/" + fixture.group.getId() + "/excuses").with(fixture.curatorJwt())
                        .contentType(MediaType.APPLICATION_JSON).content("""
                                {"studentId": "%s", "from": "%s", "to": "%s", "reason": "MEDICAL"}"""
                                .formatted(student, from, to)))
                .andExpect(status().isCreated());
    }

    private static List<String> cells(byte[] xlsx) throws Exception {
        List<String> values = new ArrayList<>();
        DataFormatter formatter = new DataFormatter();
        try (XSSFWorkbook workbook = new XSSFWorkbook(new ByteArrayInputStream(xlsx))) {
            workbook.forEach(sheet -> sheet.forEach(row -> row.forEach(cell -> values.add(
                    formatter.formatCellValue(cell)))));
        }
        return values;
    }
}
