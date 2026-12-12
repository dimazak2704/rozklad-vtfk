package ua.vtc.rozklad.core.curator;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.hasSize;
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

/**
 * The curator's reads over HTTP: the overview tiles and the threshold edges (20 hours is WARN, 40 CRITICAL), the
 * attendance matrix by month and by discipline, the MONTH threshold scope, the ETag, the semester rules and the SQL
 * budget of every read on a big group (30 students × 2 gradebooks × 200 pairs).
 */
@CoreIntegrationTest
class CuratorReadIT {

    private static final long OVERVIEW_BUDGET = 8;
    private static final long ATTENDANCE_BUDGET = 8;
    private static final long ABSENCES_BUDGET = 7;
    private static final long EXCUSES_BUDGET = 6;
    private static final long GROUPS_BUDGET = 2;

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
    }

    @AfterEach
    void cleanUp() {
        clock.reset();
        fixture.cleanUp();
    }

    @Test
    void theOverviewCountsHoursLevelsGradesAndExcuses() throws Exception {
        List<UUID> students = fixture.students(fixture.group, 4);
        UUID warn = students.get(0);
        UUID critical = students.get(1);
        UUID almost = students.get(2);
        absences(warn, 10, LocalDate.of(2026, 9, 1));      // 20 hours: the first threshold reached
        absences(critical, 20, LocalDate.of(2026, 9, 1));  // 40 hours
        absences(almost, 9, LocalDate.of(2026, 9, 1));     // 18 hours
        absences(almost, 1, LocalDate.of(2026, 10, 1));    // +2 = 20, but excused below
        fixture.absent(fixture.stpBook, students.get(3), CuratorFixture.TODAY, 1);
        UUID column = fixture.lesson(fixture.ndksBook, LocalDate.of(2026, 11, 2), 1);
        fixture.cell(column, warn, 2, null);
        fixture.cell(column, critical, 2, null);
        fixture.cell(column, almost, null, GradeAverages.NOT_CERTIFIED_MARK);
        excuse(almost, "2026-10-01", "2026-10-01");
        excuse(students.get(3), "2026-11-19", "2026-11-23");

        mvc.perform(get(path("overview")).with(fixture.curatorJwt()))
                .andExpect(status().isOk())
                .andExpect(header().exists(HttpHeaders.ETAG))
                .andExpect(jsonPath("$.group.code").value("4КІ1"))
                .andExpect(jsonPath("$.group.curator.shortName").value("Кренцін М.Д."))
                .andExpect(jsonPath("$.semester.id").value(fixture.semester.getId().toString()))
                .andExpect(jsonPath("$.asOf").value("2026-11-20"))
                .andExpect(jsonPath("$.thresholds.warnHours").value(20))
                .andExpect(jsonPath("$.thresholds.criticalHours").value(40))
                .andExpect(jsonPath("$.thresholds.scope").value("SEMESTER"))
                .andExpect(jsonPath("$.students").value(4))
                .andExpect(jsonPath("$.absentToday").value(1))
                .andExpect(jsonPath("$.hours.total").value(20 + 40 + 20 + 2))
                .andExpect(jsonPath("$.hours.excused").value(4))
                .andExpect(jsonPath("$.hours.unexcused").value(78))
                .andExpect(jsonPath("$.overWarn").value(2))
                .andExpect(jsonPath("$.overCritical").value(1))
                .andExpect(jsonPath("$.studentsWithTwos").value(2))
                .andExpect(jsonPath("$.activeExcuses").value(1))
                .andExpect(jsonPath("$.attention", hasSize(2)))
                .andExpect(jsonPath("$.attention[0].student.id").value(critical.toString()))
                .andExpect(jsonPath("$.attention[0].level").value("CRITICAL"))
                .andExpect(jsonPath("$.attention[0].unexcusedHours").value(40))
                .andExpect(jsonPath("$.attention[1].student.id").value(warn.toString()))
                .andExpect(jsonPath("$.attention[1].level").value("WARN"));
    }

    @Test
    void notCertifiedCellsAreCounted() throws Exception {
        UUID student = fixture.students(fixture.group, 1).getFirst();
        fixture.cell(fixture.lesson(fixture.stpBook, LocalDate.of(2026, 11, 2), 1), student, null,
                GradeAverages.NOT_CERTIFIED_MARK);
        mvc.perform(get(path("overview")).with(fixture.curatorJwt()))
                .andExpect(jsonPath("$.notCertified").value(1));
    }

    @Test
    void theMatrixGoesByMonthOrByDiscipline() throws Exception {
        List<UUID> students = fixture.students(fixture.group, 2);
        UUID anna = students.get(1);    // «Прикладний1»: first in the roster
        UUID bohdan = students.get(0);  // «Тестенко1»
        fixture.absent(fixture.stpBook, anna, LocalDate.of(2026, 9, 14), 1);
        fixture.absent(fixture.ndksBook, anna, LocalDate.of(2026, 10, 14), 2);
        fixture.absent(fixture.ndksBook, anna, LocalDate.of(2026, 10, 15), 2);
        fixture.leave(bohdan, LocalDate.of(2026, 10, 31));
        excuse(anna, "2026-10-15", "2026-10-15");

        mvc.perform(get(path("attendance")).with(fixture.curatorJwt()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.by").value("MONTH"))
                .andExpect(jsonPath("$.columns", hasSize(4)))
                .andExpect(jsonPath("$.columns[0].key").value("2026-09"))
                .andExpect(jsonPath("$.columns[0].label").value("вересень"))
                .andExpect(jsonPath("$.columns[3].month").value("2026-12"))
                .andExpect(jsonPath("$.rows", hasSize(2)))
                .andExpect(jsonPath("$.rows[0].student.id").value(anna.toString()))
                .andExpect(jsonPath("$.rows[0].active").value(true))
                .andExpect(jsonPath("$.rows[0].cells[0].total").value(2))
                .andExpect(jsonPath("$.rows[0].cells[1].total").value(4))
                .andExpect(jsonPath("$.rows[0].cells[1].excused").value(2))
                .andExpect(jsonPath("$.rows[0].cells[2].total").value(0))
                .andExpect(jsonPath("$.rows[0].total.unexcused").value(4))
                .andExpect(jsonPath("$.rows[0].level").value("NONE"))
                .andExpect(jsonPath("$.rows[1].memberTo").value("2026-10-31"))
                .andExpect(jsonPath("$.rows[1].active").value(false))
                .andExpect(jsonPath("$.totals[1].total").value(4))
                .andExpect(jsonPath("$.total.total").value(6));

        mvc.perform(get(path("attendance")).param("by", "discipline").with(fixture.curatorJwt()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.by").value("DISCIPLINE"))
                .andExpect(jsonPath("$.columns", hasSize(2)))
                .andExpect(jsonPath("$.columns[0].label").value("НДКС"))
                .andExpect(jsonPath("$.columns[0].disciplineId").value(fixture.ndks.getId().toString()))
                .andExpect(jsonPath("$.columns[1].label").value("СТП"))
                .andExpect(jsonPath("$.rows[0].cells[0].total").value(4))
                .andExpect(jsonPath("$.rows[0].cells[0].excused").value(2))
                .andExpect(jsonPath("$.rows[0].cells[1].total").value(2));

        mvc.perform(get(path("attendance")).param("by", "week").with(fixture.curatorJwt()))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("by"));
    }

    @Test
    void theMonthScopeMeasuresTheWorstMonth() throws Exception {
        UUID student = fixture.students(fixture.group, 1).getFirst();
        absences(student, 6, LocalDate.of(2026, 9, 1));   // 12 hours in September
        absences(student, 6, LocalDate.of(2026, 10, 1));  // 12 hours in October
        mvc.perform(get(path("attendance")).with(fixture.curatorJwt()))
                .andExpect(jsonPath("$.rows[0].measuredHours").value(24))
                .andExpect(jsonPath("$.rows[0].level").value("WARN"));

        jdbc.update("UPDATE curator_rule_set SET threshold_scope = 'MONTH', absence_warn_hours = 12, "
                + "absence_critical_hours = 30");
        mvc.perform(get(path("attendance")).with(fixture.curatorJwt()))
                .andExpect(jsonPath("$.thresholds.scope").value("MONTH"))
                .andExpect(jsonPath("$.rows[0].measuredHours").value(12))
                .andExpect(jsonPath("$.rows[0].level").value("WARN"));
        mvc.perform(get("/api/me/curator/students/" + student + "/absences").with(fixture.curatorJwt()))
                .andExpect(jsonPath("$.measuredHours").value(12))
                .andExpect(jsonPath("$.level").value("WARN"));
    }

    @Test
    void theEtagAnswersNotModifiedUntilSomethingChanges() throws Exception {
        UUID student = fixture.students(fixture.group, 1).getFirst();
        fixture.absent(fixture.stpBook, student, LocalDate.of(2026, 10, 5), 1);
        for (String read : List.of("overview", "attendance")) {
            String etag = mvc.perform(get(path(read)).with(fixture.curatorJwt()))
                    .andExpect(status().isOk()).andReturn().getResponse().getHeader(HttpHeaders.ETAG);
            mvc.perform(get(path(read)).header(HttpHeaders.IF_NONE_MATCH, etag).with(fixture.curatorJwt()))
                    .andExpect(status().isNotModified())
                    .andExpect(header().string(HttpHeaders.ETAG, etag));
            mvc.perform(get(path(read)).header(HttpHeaders.IF_NONE_MATCH, "W/" + etag).with(fixture.curatorJwt()))
                    .andExpect(status().isNotModified());
            if (read.equals("overview")) {
                excuse(student, "2026-10-05", "2026-10-05");          // the hours become excused
            } else {
                fixture.absent(fixture.ndksBook, student, LocalDate.of(2026, 10, 12), 2);  // a new absence
            }
            mvc.perform(get(path(read)).header(HttpHeaders.IF_NONE_MATCH, etag).with(fixture.curatorJwt()))
                    .andExpect(status().isOk());
        }
    }

    @Test
    void theSemesterIsTheGivenOneOrTheActiveOne() throws Exception {
        fixture.students(fixture.group, 1);
        mvc.perform(get(path("overview")).param("semesterId", fixture.semester.getId().toString())
                        .with(fixture.curatorJwt()))
                .andExpect(status().isOk());
        mvc.perform(get(path("overview")).param("semesterId", UUID.randomUUID().toString())
                        .with(fixture.curatorJwt()))
                .andExpect(status().isNotFound());
        jdbc.update("UPDATE semester SET active = false");
        mvc.perform(get(path("overview")).with(fixture.curatorJwt()))
                .andExpect(status().isUnprocessableContent())
                .andExpect(jsonPath("$.code").value("CURATOR_NO_SEMESTER"));
        mvc.perform(get(path("excuses")).with(fixture.curatorJwt()))
                .andExpect(jsonPath("$.code").value("CURATOR_NO_SEMESTER"));
        // the group check comes first: a foreign group stays 404 without a semester too
        mvc.perform(get(path("overview")).with(fixture.otherCuratorJwt()))
                .andExpect(status().isNotFound());
    }

    @Test
    void anEmptyGroupReadsAsZeros() throws Exception {
        mvc.perform(get(path("overview")).with(fixture.curatorJwt()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.students").value(0))
                .andExpect(jsonPath("$.hours.total").value(0))
                .andExpect(jsonPath("$.attention", hasSize(0)));
        mvc.perform(get(path("attendance")).param("by", "discipline").with(fixture.curatorJwt()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.rows", hasSize(0)))
                .andExpect(jsonPath("$.columns", hasSize(2)));
        mvc.perform(get(path("excuses")).with(fixture.curatorJwt()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items", hasSize(0)));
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
        for (int i = 0; i < 10; i++) {
            excuse(students.get(i), "2026-10-0" + (i % 9 + 1), "2026-10-0" + (i % 9 + 1));
        }

        assertThat(withinBudget(get(path("overview")), OVERVIEW_BUDGET)).contains("\"students\":30");
        assertThat(withinBudget(get(path("attendance")), ATTENDANCE_BUDGET)).contains("\"by\":\"MONTH\"");
        assertThat(withinBudget(get(path("attendance")).param("by", "discipline"), ATTENDANCE_BUDGET))
                .contains("\"by\":\"DISCIPLINE\"");
        assertThat(withinBudget(get("/api/me/curator/students/" + students.getFirst() + "/absences"),
                ABSENCES_BUDGET)).contains("\"excusedBy\":\"EXCUSE\"");
        assertThat(withinBudget(get(path("excuses")), EXCUSES_BUDGET)).contains("\"coveredHours\"");
        assertThat(withinBudget(get("/api/me/curator/groups"), GROUPS_BUDGET)).contains("4КІ1");
    }

    private String withinBudget(MockHttpServletRequestBuilder request, long budget) throws Exception {
        MvcResult[] result = new MvcResult[1];
        long statements = StatementCounter.count(() -> {
            try {
                result[0] = mvc.perform(request.with(fixture.curatorJwt())).andExpect(status().isOk()).andReturn();
            } catch (Exception e) {
                throw new IllegalStateException(e);
            }
        });
        assertThat(statements).as("statements of %s", request.buildRequest(context.getServletContext())
                .getRequestURI()).isLessThanOrEqualTo(budget);
        return ApiTestSupport.body(result[0]);
    }

    /** {@code count} absences of two hours on consecutive weekdays from {@code from}, pair 1 of СТП. */
    private void absences(UUID student, int count, LocalDate from) {
        LocalDate day = from;
        for (int i = 0; i < count; i++) {
            while (day.getDayOfWeek().getValue() > 5) {
                day = day.plusDays(1);
            }
            fixture.absent(fixture.stpBook, student, day, 1);
            day = day.plusDays(1);
        }
    }

    private void excuse(UUID student, String from, String to) throws Exception {
        mvc.perform(post(path("excuses")).with(fixture.curatorJwt()).contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"studentId": "%s", "from": "%s", "to": "%s", "reason": "MEDICAL"}"""
                                .formatted(student, from, to)))
                .andExpect(status().isCreated());
    }

    private String path(String read) {
        return "/api/me/curator/groups/" + fixture.group.getId() + "/" + read;
    }
}
