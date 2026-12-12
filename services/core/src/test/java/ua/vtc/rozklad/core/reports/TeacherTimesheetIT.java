package ua.vtc.rozklad.core.reports;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;
import static ua.vtc.rozklad.core.catalog.ApiTestSupport.id;

import java.io.ByteArrayInputStream;
import java.time.Instant;
import java.time.LocalDate;
import java.time.YearMonth;
import java.util.List;
import java.util.UUID;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.web.context.WebApplicationContext;
import ua.vtc.rozklad.contracts.Parity;
import ua.vtc.rozklad.core.catalog.ApiTestSupport;
import ua.vtc.rozklad.core.reports.internal.TeacherTimesheet;
import ua.vtc.rozklad.core.reports.internal.TeacherTimesheetBuilder;
import ua.vtc.rozklad.core.support.CoreIntegrationTest;
import ua.vtc.rozklad.core.support.StatementCounter;
import ua.vtc.rozklad.core.support.TestClock;
import ua.vtc.rozklad.core.support.TestJwts;
import ua.vtc.rozklad.core.timetable.TemplateLesson;
import ua.vtc.rozklad.core.timetable.TemplateLessonRepository;
import ua.vtc.rozklad.core.timetable.TimetableVersion;
import ua.vtc.rozklad.core.timetable.TimetableVersionRepository;
import ua.vtc.rozklad.core.timetable.VersionSource;

/**
 * D-04 «Мій табель» against PostgreSQL: the months of a semester add up to the accounting ledger's {@code fact}
 * (and the pairs still ahead to {@code forecast - fact}), the document downloads, a colleague's timesheet is refused,
 * and the statements do not grow with the teacher's groups beyond the ledger's own per-group read.
 */
@CoreIntegrationTest
class TeacherTimesheetIT {

    private static final List<YearMonth> SEMESTER_MONTHS = List.of(YearMonth.of(2026, 9), YearMonth.of(2026, 10),
            YearMonth.of(2026, 11), YearMonth.of(2026, 12));

    @Autowired
    private WebApplicationContext context;

    @Autowired
    private JdbcTemplate jdbc;

    @Autowired
    private TimetableVersionRepository versions;

    @Autowired
    private TemplateLessonRepository templateLessons;

    @Autowired
    private TeacherTimesheetBuilder timesheets;

    @Autowired
    private TestClock clock;

    private MockMvc mvc;
    private UUID semester;
    private UUID ki2;
    private UUID dk;
    private UUID teacher;
    private UUID colleague;

    @BeforeEach
    void data() throws Exception {
        mvc = ApiTestSupport.mockMvc(context);
        clock.stopAt(Instant.parse("2026-11-20T08:00:00Z"));
        semester = id(create("/api/admin/semesters",
                "{\"number\":1,\"startsOn\":\"2026-09-01\",\"endsOn\":\"2026-12-30\"}").andReturn());
        create("/api/admin/specialties", "{\"letters\":\"КІ\",\"name\":\"Комп’ютерна інженерія\"}");
        ki2 = id(create("/api/admin/groups", "{\"code\":\"4КІ2\"}").andReturn());
        dk = id(create("/api/admin/disciplines", "{\"name\":\"Ділова комунікація\",\"shortName\":\"ДК\"}").andReturn());
        teacher = id(create("/api/admin/teachers", "{\"lastName\":\"Тестенко\",\"shortName\":\"Тестенко\"}")
                .andReturn());
        colleague = id(create("/api/admin/teachers", "{\"lastName\":\"Зразкова\",\"shortName\":\"Зразкова\"}")
                .andReturn());
        jdbc.update("UPDATE teacher SET account_id = ? WHERE id = ?", TestJwts.KRENTSIN_ID, teacher);
    }

    @AfterEach
    void cleanUp() {
        clock.reset();
        ApiTestSupport.cleanDatabase(jdbc);
    }

    @Test
    void theMonthsOfTheSemesterAddUpToTheLedger() throws Exception {
        load(ki2, 36);
        publish(List.of(new Slot(ki2, 1, 1, Parity.BOTH, teacher),
                new Slot(ki2, 3, 2, Parity.NUMERATOR, teacher)));

        int fact = ledger("fact");
        int forecast = ledger("forecast");
        assertThat(fact).as("the ledger has counted something by 20.11").isPositive();
        int held = 0;
        int planned = 0;
        for (YearMonth month : SEMESTER_MONTHS) {
            TeacherTimesheet sheet = timesheet(month);
            held += sheet.totals().heldHours();
            planned += sheet.totals().plannedHours();
            sheet.rows().forEach(row -> {
                assertThat(row.group().code()).isEqualTo("4КІ2");
                assertThat(row.progress()).as("the ledger's row of the semester").isNotNull();
                assertThat(row.progress().fact()).isEqualTo(fact);
                assertThat(row.progress().plan()).isEqualTo(36);
            });
        }
        assertThat(held).isEqualTo(fact);
        assertThat(held + planned).isEqualTo(forecast);

        // кінець семестру: усе проведено, табель = факт обліку
        clock.stopAt(Instant.parse("2026-12-31T10:00:00Z"));
        int finalFact = ledger("fact");
        int finalHeld = 0;
        for (YearMonth month : SEMESTER_MONTHS) {
            TeacherTimesheet sheet = timesheet(month);
            assertThat(sheet.totals().plannedHours()).isZero();
            finalHeld += sheet.totals().heldHours();
        }
        assertThat(finalHeld).isEqualTo(finalFact).isEqualTo(forecast);
    }

    @Test
    void theTeacherGetsJsonAndTheDocumentAndNotAColleaguesTimesheet() throws Exception {
        load(ki2, 36);
        publish(List.of(new Slot(ki2, 1, 1, Parity.BOTH, teacher)));

        mvc.perform(get("/api/me/reports/timesheet").param("month", "2026-11").with(TestJwts.teacher()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.teacher.id").value(teacher.toString()))
                .andExpect(jsonPath("$.daysInMonth").value(30))
                .andExpect(jsonPath("$.rows[0].discipline.shortName").value("ДК"))
                // понеділки листопада: 2, 9, 16 проведені; 23, 30 попереду (20.11)
                .andExpect(jsonPath("$.totals.heldHours").value(6))
                .andExpect(jsonPath("$.totals.plannedHours").value(4));
        mvc.perform(get("/api/me/reports/timesheet").param("teacherId", colleague.toString())
                        .with(TestJwts.teacher()))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("REPORT_FORBIDDEN"));
        mvc.perform(get("/api/me/reports/timesheet").param("teacherId", colleague.toString())
                        .with(TestJwts.admin()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.rows").isEmpty());
        mvc.perform(get("/api/me/reports/timesheet").param("teacherId", UUID.randomUUID().toString())
                        .with(TestJwts.admin()))
                .andExpect(status().isNotFound());

        MvcResult file = mvc.perform(post("/api/me/reports/teacher-timesheet").param("format", "xlsx")
                        .contentType(MediaType.APPLICATION_JSON).content("{\"month\":\"2026-11\"}")
                        .with(TestJwts.teacher()))
                .andExpect(status().isOk())
                .andExpect(header().exists("X-Report-Job-Id"))
                .andReturn();
        try (var workbook = new XSSFWorkbook(new ByteArrayInputStream(file.getResponse().getContentAsByteArray()))) {
            assertThat(workbook.getSheetAt(0).getPhysicalNumberOfRows()).isPositive();
        }
        mvc.perform(post("/api/me/reports/teacher-timesheet").param("format", "xlsx")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"teacherId\":\"%s\"}".formatted(colleague)).with(TestJwts.teacher()))
                .andExpect(status().isForbidden());
    }

    /**
     * The colleague teaching three groups costs at most the ledger's one lesson read per extra group (its
     * {@code progressOfGroups} reads lessons group by group); names come in one batch each.
     */
    @Test
    void statementsGrowOnlyByTheLedgersPerGroupRead() throws Exception {
        UUID ki3 = id(create("/api/admin/groups", "{\"code\":\"4КІ3\"}").andReturn());
        UUID ki4 = id(create("/api/admin/groups", "{\"code\":\"4КІ4\"}").andReturn());
        load(ki2, 36);
        load(ki3, 36);
        load(ki4, 36);
        publish(List.of(new Slot(ki2, 1, 1, Parity.BOTH, teacher), new Slot(ki2, 2, 1, Parity.BOTH, teacher),
                new Slot(ki2, 3, 1, Parity.BOTH, colleague), new Slot(ki3, 4, 1, Parity.BOTH, colleague),
                new Slot(ki4, 5, 1, Parity.BOTH, colleague)));
        YearMonth november = YearMonth.of(2026, 11);
        LocalDate today = LocalDate.of(2026, 11, 20);

        long oneGroup = StatementCounter.count(() -> assertThat(timesheets.timesheet(teacher, november, today)
                .rows()).hasSize(1));
        long threeGroups = StatementCounter.count(() -> assertThat(timesheets.timesheet(colleague, november, today)
                .rows()).hasSize(3));

        assertThat(oneGroup).as("statements for one group").isLessThanOrEqualTo(16);
        assertThat(threeGroups).as("statements for three groups vs one (%d)", oneGroup)
                .isLessThanOrEqualTo(oneGroup + 2);
    }

    private TeacherTimesheet timesheet(YearMonth month) {
        return timesheets.timesheet(teacher, month, LocalDate.now(clock));
    }

    /** The accounting row of 4КІ2 ДК. */
    private int ledger(String field) throws Exception {
        MvcResult result = mvc.perform(get("/api/admin/accounting").param("semesterId", semester.toString())
                        .param("groupId", ki2.toString()).with(TestJwts.admin()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[0].discipline.shortName").value("ДК"))
                .andReturn();
        return ApiTestSupport.<Integer>read(result, "$[0]." + field);
    }

    private void load(UUID group, int plannedHours) throws Exception {
        create("/api/admin/load", """
                {"semesterId":"%s","groupId":"%s","disciplineId":"%s","hoursPerWeek":2,"plannedHours":%d}"""
                .formatted(semester, group, dk, plannedHours))
                .andExpect(status().isCreated());
    }

    private void publish(List<Slot> slots) throws Exception {
        TimetableVersion version = versions.save(new TimetableVersion(semester, "Розклад", VersionSource.IMPORT));
        for (Slot slot : slots) {
            TemplateLesson lesson = new TemplateLesson(version.getId(), slot.weekday(), slot.pair(), slot.parity(),
                    slot.group(), 0, dk);
            lesson.setTeacherId(slot.teacher());
            templateLessons.save(lesson);
        }
        mvc.perform(post("/api/admin/timetable/versions/{id}/publish", version.getId()).with(TestJwts.admin())
                        .contentType(MediaType.APPLICATION_JSON).content("{\"effectiveFrom\":\"2026-09-01\"}"))
                .andExpect(status().isOk());
    }

    private ResultActions create(String path, String json) throws Exception {
        return mvc.perform(post(path).with(TestJwts.admin()).contentType(MediaType.APPLICATION_JSON).content(json));
    }

    private record Slot(UUID group, int weekday, int pair, Parity parity, UUID teacher) {
    }
}
