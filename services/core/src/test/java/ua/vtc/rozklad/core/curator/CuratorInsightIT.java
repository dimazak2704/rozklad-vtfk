package ua.vtc.rozklad.core.curator;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.containsInAnyOrder;
import static org.hamcrest.Matchers.hasSize;
import static org.hamcrest.Matchers.nullValue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import jakarta.persistence.EntityManager;
import java.sql.Timestamp;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.JwtRequestPostProcessor;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.context.WebApplicationContext;
import ua.vtc.rozklad.core.catalog.ApiTestSupport;
import ua.vtc.rozklad.core.journal.GradeAverages;
import ua.vtc.rozklad.core.support.CoreIntegrationTest;
import ua.vtc.rozklad.core.support.StatementCounter;
import ua.vtc.rozklad.core.support.TestClock;
import ua.vtc.rozklad.core.support.TestJwts;

/**
 * The curator's second-wave reads over HTTP (C-04, C-05, C-06): the grades summary with the 12-point gradebook
 * converted to five points, the risk list with every rule's reason, the student card, the admin's live count of
 * draft rules, the 404 of a foreign group and the SQL budget of each read on a big group.
 *
 * <p>Students (roster order): Вигадан1 (20 hours of absences), Зразкова1 («на» in СТП), Прикладний1 (two twos in
 * СТП), Тестенко1 (steady; 10 and 11 of 12 in НДКС).
 */
@CoreIntegrationTest
class CuratorInsightIT {

    private static final long GRADES_BUDGET = 5;
    private static final long GRADES_CONVERTED_BUDGET = 6;
    private static final long RISKS_BUDGET = 9;
    private static final long CARD_BUDGET = 11;
    private static final long NOTES_BUDGET = 4;
    private static final long LABELS_BUDGET = 5;
    /** The semester and the groups, then per group the roster and, with students, four reads; one group here. */
    private static final long PREVIEW_BUDGET = 2 + 1 + 1 + 4;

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
    private UUID steady;
    private UUID twos;
    private UUID notCertified;
    private UUID absent;
    private int day;

    @BeforeEach
    void group() {
        clock.stopAt(CuratorFixture.NOW);
        mvc = ApiTestSupport.mockMvc(context);
        fixture = new CuratorFixture(transaction, entityManager, jdbc).create();
        day = 0;
    }

    @AfterEach
    void cleanUp() {
        clock.reset();
        fixture.cleanUp();
    }

    /** The four students of the class comment with their grades and absences. */
    private void scenario() {
        List<UUID> students = fixture.students(fixture.group, 4);
        steady = students.get(0);
        twos = students.get(1);
        notCertified = students.get(2);
        absent = students.get(3);
        fixture.scale(fixture.ndksBook, "TWELVE");
        grade(fixture.stpBook, steady, 5);
        grade(fixture.stpBook, steady, 4);
        grade(fixture.ndksBook, steady, 10);
        grade(fixture.ndksBook, steady, 11);
        grade(fixture.stpBook, twos, 2);
        grade(fixture.stpBook, twos, 2);
        grade(fixture.stpBook, twos, 3);
        grade(fixture.stpBook, notCertified, 5);
        fixture.cell(column(fixture.stpBook), notCertified, null, GradeAverages.NOT_CERTIFIED_MARK);
        grade(fixture.ndksBook, absent, 7);
        LocalDate date = LocalDate.of(2026, 9, 1);
        for (int i = 0; i < 10; i++) {
            while (date.getDayOfWeek().getValue() > 5) {
                date = date.plusDays(1);
            }
            fixture.absent(fixture.stpBook, absent, date, 4);
            date = date.plusDays(1);
        }
    }

    @Test
    void theGradesSummaryShowsEveryGradebookInItsScaleAndOnFivePoints() throws Exception {
        scenario();
        mvc.perform(get(path("grades")).with(fixture.curatorJwt()))
                .andExpect(status().isOk())
                .andExpect(header().exists(HttpHeaders.ETAG))
                .andExpect(jsonPath("$.group.code").value("4КІ1"))
                .andExpect(jsonPath("$.disciplines", hasSize(2)))
                .andExpect(jsonPath("$.disciplines[0].shortName").value("НДКС"))
                .andExpect(jsonPath("$.disciplines[0].scale").value("TWELVE"))
                .andExpect(jsonPath("$.disciplines[1].shortName").value("СТП"))
                .andExpect(jsonPath("$.disciplines[1].scale").value("FIVE"))
                .andExpect(jsonPath("$.rows", hasSize(4)))
                .andExpect(jsonPath("$.rows[0].student.id").value(absent.toString()))
                .andExpect(jsonPath("$.rows[0].cells[0].average").value(7.0))
                .andExpect(jsonPath("$.rows[0].cells[0].averageFive").value(4.0))
                .andExpect(jsonPath("$.rows[2].student.id").value(twos.toString()))
                .andExpect(jsonPath("$.rows[2].cells[0]").value(nullValue()))
                .andExpect(jsonPath("$.rows[2].cells[1].average").value(2.33))
                .andExpect(jsonPath("$.rows[2].cells[1].twos").value(2))
                .andExpect(jsonPath("$.rows[2].twos").value(2))
                .andExpect(jsonPath("$.rows[3].student.id").value(steady.toString()))
                .andExpect(jsonPath("$.rows[3].active").value(true))
                .andExpect(jsonPath("$.rows[3].cells[0].average").value(10.5))
                .andExpect(jsonPath("$.rows[3].cells[0].averageFive").value(5.0))
                .andExpect(jsonPath("$.rows[3].cells[1].average").value(4.5))
                .andExpect(jsonPath("$.rows[3].averageFive").value(4.75))
                .andExpect(jsonPath("$.rows[1].cells[1].notCertified").value(1))
                .andExpect(jsonPath("$.disciplineAverages[0]").value(8.75));
    }

    @Test
    void anUnchangedSummaryIsNotSentAgain() throws Exception {
        scenario();
        String etag = mvc.perform(get(path("grades")).with(fixture.curatorJwt())).andReturn().getResponse()
                .getHeader(HttpHeaders.ETAG);
        mvc.perform(get(path("grades")).with(fixture.curatorJwt()).header(HttpHeaders.IF_NONE_MATCH, etag))
                .andExpect(status().isNotModified());
        grade(fixture.stpBook, steady, 3);
        mvc.perform(get(path("grades")).with(fixture.curatorJwt()).header(HttpHeaders.IF_NONE_MATCH, etag))
                .andExpect(status().isOk());
    }

    @Test
    void theRiskListGivesEveryStudentAndTheReasonsThatFire() throws Exception {
        scenario();
        mvc.perform(get(path("risks")).with(fixture.curatorJwt()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.students").value(4))
                .andExpect(jsonPath("$.atRisk").value(3))
                .andExpect(jsonPath("$.rules.risk.twosMin").value(2))
                .andExpect(jsonPath("$.rules.debtsKnown").value(false))
                .andExpect(jsonPath("$.byRule.TWOS").value(1))
                .andExpect(jsonPath("$.byRule.NOT_CERTIFIED").value(1))
                .andExpect(jsonPath("$.byRule.ABSENCES").value(1))
                .andExpect(jsonPath("$.byRule.DEBTS").value(0))
                .andExpect(jsonPath("$.rows[0].student.id").value(absent.toString()))
                .andExpect(jsonPath("$.rows[0].atRisk").value(true))
                .andExpect(jsonPath("$.rows[0].level").value("WARN"))
                .andExpect(jsonPath("$.rows[0].measuredHours").value(20))
                .andExpect(jsonPath("$.rows[0].reasons[0].rule").value("ABSENCES"))
                .andExpect(jsonPath("$.rows[0].reasons[0].text")
                        .value("Пропуски без поважної причини: 20 год (поріг — 20 год)"))
                .andExpect(jsonPath("$.rows[1].reasons[*].rule").value(org.hamcrest.Matchers.hasItem("NOT_CERTIFIED")))
                .andExpect(jsonPath("$.rows[2].reasons[*].rule").value(containsInAnyOrder("TWOS", "AVERAGE")))
                .andExpect(jsonPath("$.rows[2].reasons[0].discipline.shortName").value("СТП"))
                .andExpect(jsonPath("$.rows[2].reasons[0].text").value("СТП: 2 незадовільні оцінки (поріг — 2)"))
                .andExpect(jsonPath("$.rows[2].reasons[1].text").value("СТП: середній бал 2,33 — нижче 3,00"))
                .andExpect(jsonPath("$.rows[3].atRisk").value(false))
                .andExpect(jsonPath("$.rows[3].reasons", hasSize(0)))
                .andExpect(jsonPath("$.rows[3].noteCount").value(0));
    }

    @Test
    void anExcuseTakesTheAbsencesOutOfTheRisk() throws Exception {
        scenario();
        mvc.perform(post(path("excuses")).with(fixture.curatorJwt()).contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"studentId": "%s", "from": "2026-09-01", "to": "2026-09-02", "reason": "MEDICAL"}"""
                                .formatted(absent)))
                .andExpect(status().isCreated());
        mvc.perform(get(path("risks")).with(fixture.curatorJwt()))
                .andExpect(jsonPath("$.rows[0].atRisk").value(false))
                .andExpect(jsonPath("$.rows[0].measuredHours").value(16))
                .andExpect(jsonPath("$.atRisk").value(2));
    }

    @Test
    void stricterRulesAreReadOnTheNextRequest() throws Exception {
        scenario();
        jdbc.update("UPDATE curator_rule_set SET risk_average_below = 4.80, risk_absence_level = 'CRITICAL'");
        mvc.perform(get(path("risks")).with(fixture.curatorJwt()))
                .andExpect(jsonPath("$.rules.risk.averageBelow").value(4.8))
                .andExpect(jsonPath("$.rows[0].reasons[*].rule").value(containsInAnyOrder("AVERAGE")))
                .andExpect(jsonPath("$.rows[3].reasons[*].rule").value(containsInAnyOrder("AVERAGE")))
                .andExpect(jsonPath("$.rows[3].reasons[0].discipline.shortName").value("СТП"));
    }

    @Test
    void theCardShowsAttendanceGradesRiskLabelsAndNotes() throws Exception {
        scenario();
        mvc.perform(post(path("students/" + twos + "/notes")).with(fixture.curatorJwt())
                        .contentType(MediaType.APPLICATION_JSON).content("""
                                {"body": "Розмова з батьками 12.11, домовились про відпрацювання."}"""))
                .andExpect(status().isCreated());
        UUID label = fixture.studentLabel("Староста", null, true);
        mvc.perform(post(path("labels")).with(fixture.curatorJwt()).contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"studentId": "%s", "labelId": "%s"}""".formatted(twos, label)))
                .andExpect(status().isCreated());

        mvc.perform(get("/api/me/curator/students/" + twos).with(fixture.curatorJwt()))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andExpect(jsonPath("$.student.id").value(twos.toString()))
                .andExpect(jsonPath("$.group.code").value("4КІ1"))
                .andExpect(jsonPath("$.attendance.hours.total").value(0))
                .andExpect(jsonPath("$.attendance.level").value("NONE"))
                .andExpect(jsonPath("$.grades", hasSize(2)))
                .andExpect(jsonPath("$.grades[0].discipline.shortName").value("НДКС"))
                .andExpect(jsonPath("$.grades[0].grades").value(nullValue()))
                .andExpect(jsonPath("$.grades[1].grades.average").value(2.33))
                .andExpect(jsonPath("$.risk.atRisk").value(true))
                .andExpect(jsonPath("$.risk.reasons[*].rule").value(containsInAnyOrder("TWOS", "AVERAGE")))
                .andExpect(jsonPath("$.labels", hasSize(1)))
                .andExpect(jsonPath("$.labels[0].name").value("Староста"))
                .andExpect(jsonPath("$.labels[0].groupWide").value(true))
                .andExpect(jsonPath("$.labels[0].editable").value(true))
                .andExpect(jsonPath("$.notes", hasSize(1)))
                .andExpect(jsonPath("$.notes[0].body").value("Розмова з батьками 12.11, домовились про відпрацювання."))
                .andExpect(jsonPath("$.notes[0].createdBy").value("Кренцін М.Д."))
                .andExpect(jsonPath("$.notes[0].mine").value(true));

        mvc.perform(get("/api/me/curator/students/" + absent).with(fixture.curatorJwt()))
                .andExpect(jsonPath("$.attendance.hours.unexcused").value(20))
                .andExpect(jsonPath("$.attendance.level").value("WARN"))
                .andExpect(jsonPath("$.risk.reasons[0].rule").value("ABSENCES"));

        // the list shows the label chip and the note count
        mvc.perform(get(path("risks")).with(fixture.curatorJwt()))
                .andExpect(jsonPath("$.rows[2].noteCount").value(1))
                .andExpect(jsonPath("$.rows[2].labels[0].name").value("Староста"));
    }

    @Test
    void anotherCuratorAndATeacherWithoutTheGroupGet404() throws Exception {
        scenario();
        for (JwtRequestPostProcessor jwt : List.of(fixture.otherCuratorJwt(), fixture.strangerJwt())) {
            mvc.perform(get(path("grades")).with(jwt)).andExpect(status().isNotFound());
            mvc.perform(get(path("risks")).with(jwt)).andExpect(status().isNotFound());
            mvc.perform(get("/api/me/curator/students/" + twos).with(jwt)).andExpect(status().isNotFound());
        }
        mvc.perform(get(path("grades")).with(TestJwts.admin())).andExpect(status().isOk());
        mvc.perform(get("/api/me/curator/students/" + twos).with(TestJwts.admin())).andExpect(status().isOk());
        mvc.perform(get("/api/me/curator/students/" + UUID.randomUUID()).with(TestJwts.admin()))
                .andExpect(status().isNotFound());
    }

    @Test
    void anEmptyGroupReadsAsEmptyLists() throws Exception {
        mvc.perform(get(path("grades")).with(fixture.curatorJwt()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.rows", hasSize(0)))
                .andExpect(jsonPath("$.disciplines", hasSize(2)))
                .andExpect(jsonPath("$.averageFive").value(nullValue()));
        mvc.perform(get(path("risks")).with(fixture.curatorJwt()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.students").value(0))
                .andExpect(jsonPath("$.rows", hasSize(0)));
    }

    @Test
    void theRuleEditorCountsWhoTheDraftPutsAtRiskWithoutSaving() throws Exception {
        scenario();
        fixture.students(fixture.otherGroup, 2);
        String draft = """
                {"absenceWarnHours": 20, "absenceCriticalHours": 40, "thresholdScope": "SEMESTER",
                 "risk": {"twosMin": 2, "notCertifiedMin": 1, "averageBelow": 3.00, "absenceLevel": "WARN",
                          "debtsMin": 1}}""";
        mvc.perform(post("/api/admin/curator/rules/preview").with(TestJwts.admin())
                        .contentType(MediaType.APPLICATION_JSON).content(draft))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.groups").value(2))
                .andExpect(jsonPath("$.students").value(6))
                .andExpect(jsonPath("$.atRisk").value(3))
                .andExpect(jsonPath("$.byRule.TWOS").value(1))
                .andExpect(jsonPath("$.debtsKnown").value(false));
        String lenient = draft.replace("\"absenceWarnHours\": 20", "\"absenceWarnHours\": 21")
                .replace("\"notCertifiedMin\": 1", "\"notCertifiedMin\": 5")
                .replace("\"averageBelow\": 3.00", "\"averageBelow\": 2.00")
                .replace("\"twosMin\": 2", "\"twosMin\": 3");
        mvc.perform(post("/api/admin/curator/rules/preview").with(TestJwts.admin())
                        .contentType(MediaType.APPLICATION_JSON).content(lenient))
                .andExpect(jsonPath("$.atRisk").value(0));
        assertThat(jdbc.queryForObject("SELECT version FROM curator_rule_set", Long.class)).isZero();

        mvc.perform(post("/api/admin/curator/rules/preview").with(TestJwts.admin())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(draft.replace("\"absenceCriticalHours\": 40", "\"absenceCriticalHours\": 20")))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("absenceCriticalHours"));
        mvc.perform(post("/api/admin/curator/rules/preview").with(fixture.curatorJwt())
                        .contentType(MediaType.APPLICATION_JSON).content(draft))
                .andExpect(status().isForbidden());
    }

    @Test
    void everyReadStaysWithinItsBudgetOnABigGroup() throws Exception {
        List<UUID> students = fixture.students(fixture.group, 30);
        jdbc.update("""
                INSERT INTO journal_column (id, gradebook_id, kind, subgroup_number, slot_date, slot_pair,
                                            lesson_origin, lesson_kind, teacher_id, online, state, position,
                                            counts_in_average, created_at, updated_at, version)
                SELECT gen_random_uuid(), g.id, 'LESSON', 0, DATE '2026-09-01' + (n / 4), n % 4 + 1, 'TEMPLATE',
                       'LECTURE', ?, false, 'ACTIVE', 0, true, now(), now(), 0
                FROM gradebook g CROSS JOIN generate_series(0, 199) n
                WHERE g.group_id = ?""", fixture.curator.getId(), fixture.group.getId());
        Timestamp now = Timestamp.from(CuratorFixture.NOW);
        jdbc.update("""
                INSERT INTO journal_entry (id, gradebook_id, column_id, student_id, grade, mark_id, updated_by,
                                           created_at, updated_at, version)
                SELECT gen_random_uuid(), c.gradebook_id, c.id, s.id,
                       CASE WHEN (c.slot_pair + s.n) % 5 = 0 THEN NULL ELSE 1 + (c.slot_pair + s.n) % 5 END,
                       CASE WHEN (c.slot_pair + s.n) % 5 = 0 THEN ?::uuid END, 'Кренцін М.Д.', ?, ?, 0
                FROM journal_column c JOIN gradebook g ON g.id = c.gradebook_id
                     CROSS JOIN (SELECT id, row_number() OVER (ORDER BY id) AS n FROM unnest(?::uuid[]) AS id) s
                WHERE g.group_id = ?""", CuratorFixture.ABSENT.toString(), now, now,
                students.stream().map(UUID::toString).toArray(String[]::new), fixture.group.getId());
        UUID label = fixture.studentLabel("Староста", null, false);
        for (int i = 0; i < 5; i++) {
            mvc.perform(post(path("students/" + students.get(i) + "/notes")).with(fixture.curatorJwt())
                    .contentType(MediaType.APPLICATION_JSON).content("{\"body\": \"Нотатка " + i + "\"}"))
                    .andExpect(status().isCreated());
            mvc.perform(post(path("labels")).with(fixture.curatorJwt()).contentType(MediaType.APPLICATION_JSON)
                            .content("{\"studentId\": \"%s\", \"labelId\": \"%s\"}".formatted(students.get(i), label)))
                    .andExpect(status().isCreated());
        }

        assertThat(withinBudget(get(path("grades")), GRADES_BUDGET)).contains("\"rows\"");
        assertThat(withinBudget(get(path("risks")), RISKS_BUDGET)).contains("\"atRisk\"");
        assertThat(withinBudget(get("/api/me/curator/students/" + students.getFirst()), CARD_BUDGET))
                .contains("\"notes\"");
        assertThat(withinBudget(get(path("students/" + students.getFirst() + "/notes")), NOTES_BUDGET))
                .contains("Нотатка 0");
        assertThat(withinBudget(get(path("labels")), LABELS_BUDGET)).contains("Староста");
        assertThat(withinBudget(post("/api/admin/curator/rules/preview").contentType(MediaType.APPLICATION_JSON)
                .content("""
                        {"absenceWarnHours": 20, "absenceCriticalHours": 40, "thresholdScope": "SEMESTER",
                         "risk": {"twosMin": 2, "notCertifiedMin": 1, "averageBelow": 3.00, "absenceLevel": "WARN",
                                  "debtsMin": 1}}"""), PREVIEW_BUDGET, TestJwts.admin())).contains("\"students\":30");
        fixture.scale(fixture.ndksBook, "TWELVE");
        assertThat(withinBudget(get(path("grades")), GRADES_CONVERTED_BUDGET)).contains("TWELVE");
    }

    private String withinBudget(MockHttpServletRequestBuilder request, long budget) throws Exception {
        return withinBudget(request, budget, fixture.curatorJwt());
    }

    private String withinBudget(MockHttpServletRequestBuilder request, long budget, JwtRequestPostProcessor jwt)
            throws Exception {
        MvcResult[] result = new MvcResult[1];
        long statements = StatementCounter.count(() -> {
            try {
                result[0] = mvc.perform(request.with(jwt)).andExpect(status().isOk()).andReturn();
            } catch (Exception e) {
                throw new IllegalStateException(e);
            }
        });
        assertThat(statements).as("statements of %s", request.buildRequest(context.getServletContext())
                .getRequestURI()).isLessThanOrEqualTo(budget);
        return ApiTestSupport.body(result[0]);
    }

    /** A grade of the student at a new pair of the gradebook (one pair per weekday from 2 November). */
    private void grade(UUID gradebookId, UUID student, int grade) {
        fixture.cell(column(gradebookId), student, grade, null);
    }

    private UUID column(UUID gradebookId) {
        LocalDate date = LocalDate.of(2026, 11, 2).plusDays(day / 3);
        int pair = day % 3 + 1;
        day++;
        return fixture.lesson(gradebookId, date, pair);
    }

    private String path(String read) {
        return "/api/me/curator/groups/" + fixture.group.getId() + "/" + read;
    }
}
