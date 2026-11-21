package ua.vtc.rozklad.core.journal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.hasSize;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import jakarta.persistence.EntityManager;
import jakarta.persistence.EntityManagerFactory;
import java.sql.Date;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.hibernate.SessionFactory;
import org.hibernate.stat.Statistics;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.JwtRequestPostProcessor;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.context.WebApplicationContext;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import ua.vtc.rozklad.core.catalog.ApiTestSupport;
import ua.vtc.rozklad.core.catalog.Discipline;
import ua.vtc.rozklad.core.catalog.StudentGroup;
import ua.vtc.rozklad.core.catalog.Teacher;
import ua.vtc.rozklad.core.journal.internal.GradebookReadService;
import ua.vtc.rozklad.core.support.CoreIntegrationTest;
import ua.vtc.rozklad.core.support.TestClock;
import ua.vtc.rozklad.core.support.TestJwts;

/**
 * The gradebook lists and one read on a college-sized semester (1f-1 speed): 60 groups × 10 disciplines = 600
 * gradebooks with 20 pairs each, as on the stand. The teacher's list, the admin's list and a group's list each cost
 * a fixed number of statements, and the lists plan well below PostgreSQL's JIT threshold: the former correlated query
 * crossed it, and JIT compilation alone took ~0.4 s of a 0.75 s list on the stand. A 30-student × 60-pair gradebook
 * with every cell and topic filled reads within the read budget, and its 304 costs two statements.
 */
@CoreIntegrationTest
class GradebookListBudgetIT {

    /**
     * The list statement, the teachers' names, the member counts, the caller's teacher and the semester (two
     * statements of the calendar module: the semester and its academic year).
     */
    private static final long LIST_BUDGET = 6;
    /** The same and the group (two statements of the catalog: the group and its subgroups). */
    private static final long GROUP_BUDGET = 8;
    /** Header with access, bells, columns with changes and topics, cells, members, statuses, marks, labels, … */
    private static final long READ_BUDGET = 12;
    /** The header with access and the bells: an unchanged gradebook answers 304 from these. */
    private static final long NOT_MODIFIED_BUDGET = 3;
    /** PostgreSQL's default {@code jit_above_cost}. */
    private static final double JIT_ABOVE_COST = 100_000;

    private static final Logger log = LoggerFactory.getLogger(GradebookListBudgetIT.class);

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

    @Autowired
    private JsonMapper json;

    private MockMvc mvc;
    private JournalFixture fixture;

    @BeforeEach
    void aCollegeSizedSemester() {
        clock.stopAt(JournalFixture.NOW);
        mvc = ApiTestSupport.mockMvc(context);
        fixture = new JournalFixture(transaction, entityManager, jdbc).create();
        fixture.students(30, fixture.semester.getStartsOn());
        List<Teacher> teachers = new ArrayList<>();
        for (int t = 0; t < 30; t++) {
            teachers.add(fixture.schedule.teacher("Викладач" + t + " Т.Т.", "Викладач" + t));
        }
        List<Discipline> disciplines = new ArrayList<>();
        for (int d = 0; d < 10; d++) {
            disciplines.add(fixture.schedule.discipline("Д" + d, "Дисципліна " + d));
        }
        List<Object[]> gradebooks = new ArrayList<>();
        List<Object[]> loads = new ArrayList<>();
        List<Object[]> loadTeachers = new ArrayList<>();
        for (int g = 0; g < 60; g++) {
            StudentGroup group = g == 0 ? fixture.group : fixture.schedule.group("Г" + g, 1 + g % 4);
            for (int d = 0; d < disciplines.size(); d++) {
                UUID gradebook = UUID.randomUUID();
                UUID load = UUID.randomUUID();
                // Кренцін веде дисципліну 0 у перших трьох групах; решту — пул викладачів
                UUID teacher = g < 3 && d == 0 ? fixture.owner.getId() : teachers.get((g + d) % 30).getId();
                gradebooks.add(new Object[] {gradebook, fixture.semester.getId(), group.getId(),
                        disciplines.get(d).getId()});
                loads.add(new Object[] {load, fixture.semester.getId(), group.getId(), disciplines.get(d).getId()});
                loadTeachers.add(new Object[] {UUID.randomUUID(), load, teacher});
            }
        }
        jdbc.batchUpdate("""
                INSERT INTO gradebook (id, semester_id, group_id, discipline_id, revision, created_at, updated_at,
                                       version)
                VALUES (?, ?, ?, ?, 0, now(), now(), 0)""", gradebooks);
        jdbc.batchUpdate("""
                INSERT INTO load_item (id, semester_id, group_id, discipline_id, hours_per_week, planned_hours,
                                       created_at, updated_at, version)
                VALUES (?, ?, ?, ?, 2, 64, now(), now(), 0)""", loads);
        jdbc.batchUpdate("INSERT INTO load_item_teacher (id, load_item_id, subgroup_number, teacher_id) "
                + "VALUES (?, ?, 0, ?)", loadTeachers);
        jdbc.update("""
                INSERT INTO journal_column (id, gradebook_id, kind, subgroup_number, slot_date, slot_pair,
                                            lesson_origin, lesson_kind, teacher_id, online, state, position,
                                            counts_in_average, created_at, updated_at, version)
                SELECT gen_random_uuid(), g.id, 'LESSON', 0, ?::date + n * 3, 1 + n %% 4, 'TEMPLATE', 'LECTURE',
                       lt.teacher_id, false, 'ACTIVE', 1 + n %% 4, true, now(), now(), 0
                FROM gradebook g
                         JOIN load_item li ON li.semester_id = g.semester_id AND li.group_id = g.group_id
                             AND li.discipline_id = g.discipline_id
                         JOIN load_item_teacher lt ON lt.load_item_id = li.id
                         CROSS JOIN generate_series(0, 19) n
                WHERE g.discipline_id <> ?""".replace("%%", "%"), Date.valueOf(fixture.semester.getStartsOn()),
                fixture.stp.getId());
        jdbc.execute("ANALYZE gradebook, journal_column, load_item, load_item_teacher, student_group, journal_entry");
    }

    @AfterEach
    void cleanUp() {
        clock.reset();
        fixture.cleanUp();
    }

    @Test
    void theTeachersListIsOneCheapStatementOnABigSemester() throws Exception {
        assertThat(jdbc.queryForObject("SELECT count(*) FROM gradebook", Long.class)).isEqualTo(601);

        long statements = statements(() -> mine(fixture.ownerJwt()).andExpect(status().isOk())
                .andExpect(jsonPath("$", hasSize(4)))
                .andExpect(jsonPath("$[0].role").value("OWNER")));
        assertThat(statements).isLessThanOrEqualTo(LIST_BUDGET);
        assertThat(statements(() -> mine(fixture.curatorJwt()).andExpect(jsonPath("$", hasSize(11)))))
                .isLessThanOrEqualTo(LIST_BUDGET);

        double cost = planCost(GradebookReadService.teacherListSql(), fixture.owner.getId());
        double semester = planCost(GradebookReadService.semesterListSql(), null);
        log.info("list plan cost: teacher {}, whole semester {} (JIT above {})", cost, semester, JIT_ABOVE_COST);
        assertThat(cost).isLessThan(JIT_ABOVE_COST / 10);
        assertThat(semester).as("the admin's 601 rows").isLessThan(JIT_ABOVE_COST);

        long started = System.nanoTime();
        for (int i = 0; i < 5; i++) {
            mine(fixture.ownerJwt()).andExpect(status().isOk());
        }
        log.info("teacher list warm: {} ms per call", (System.nanoTime() - started) / 5_000_000);
        started = System.nanoTime();
        for (int i = 0; i < 3; i++) {
            mvc.perform(get("/api/admin/journal/gradebooks").param("semesterId", fixture.semester.getId().toString())
                    .with(TestJwts.admin())).andExpect(status().isOk());
        }
        log.info("admin list of 601 warm: {} ms per call", (System.nanoTime() - started) / 3_000_000);
    }

    @Test
    void theAdminsAndTheGroupsListsStayWithinTheirBudgets() throws Exception {
        assertThat(statements(() -> mvc.perform(get("/api/admin/journal/gradebooks")
                        .param("semesterId", fixture.semester.getId().toString()).with(TestJwts.admin()))
                .andExpect(jsonPath("$", hasSize(601)))))
                .isLessThanOrEqualTo(LIST_BUDGET);
        assertThat(statements(() -> mvc.perform(get("/api/me/journal/groups/{id}/gradebooks", fixture.group.getId())
                        .param("semesterId", fixture.semester.getId().toString()).with(fixture.ownerJwt()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$", hasSize(11)))))
                .isLessThanOrEqualTo(GROUP_BUDGET);
    }

    @Test
    void aThirtyBySixtyGradebookReadsWithinTheBudget() throws Exception {
        jdbc.update("""
                INSERT INTO journal_column (id, gradebook_id, kind, subgroup_number, slot_date, slot_pair,
                                            lesson_origin, lesson_kind, teacher_id, online, state, position,
                                            counts_in_average, created_at, updated_at, version)
                SELECT gen_random_uuid(), ?, 'LESSON', 0, ?::date + n / 2, 1 + n % 2, 'TEMPLATE', 'PRACTICE', ?,
                       false, 'ACTIVE', 1 + n % 2, true, now(), now(), 0
                FROM generate_series(0, 59) n""", fixture.gradebookId, Date.valueOf(fixture.semester.getStartsOn()),
                fixture.owner.getId());
        int cells = jdbc.update("""
                INSERT INTO journal_entry (id, gradebook_id, column_id, student_id, grade, updated_by, created_at,
                                           updated_at, version)
                SELECT gen_random_uuid(), c.gradebook_id, c.id, m.student_id, 1 + abs(hashtext(c.id::text)) % 12,
                       'Кренцін М.Д.', now(), now(), 0
                FROM journal_column c CROSS JOIN student_membership m
                WHERE c.gradebook_id = ? AND m.group_id = ?""", fixture.gradebookId, fixture.group.getId());
        assertThat(cells).isEqualTo(30 * 60);
        jdbc.update("""
                INSERT INTO lesson_log (id, gradebook_id, column_id, topic, updated_by, created_at, updated_at,
                                        version)
                SELECT gen_random_uuid(), c.gradebook_id, c.id, 'Тема ' || c.slot_date, 'Кренцін М.Д.', now(),
                       now(), 0
                FROM journal_column c WHERE c.gradebook_id = ?""", fixture.gradebookId);
        jdbc.execute("ANALYZE journal_column, journal_entry, lesson_log");

        String[] etag = new String[1];
        long statements = statements(() -> etag[0] = read().andExpect(status().isOk())
                .andExpect(jsonPath("$.students", hasSize(30)))
                .andExpect(jsonPath("$.columns", hasSize(60)))
                .andExpect(jsonPath("$.entries", hasSize(1800)))
                .andExpect(jsonPath("$.log", hasSize(60)))
                .andReturn().getResponse().getHeader("ETag"));
        assertThat(statements).isLessThanOrEqualTo(READ_BUDGET);
        assertThat(statements(() -> mvc.perform(get("/api/me/journal/gradebooks/{id}", fixture.gradebookId)
                        .with(fixture.ownerJwt()).header("If-None-Match", etag[0]))
                .andExpect(status().isNotModified())))
                .isLessThanOrEqualTo(NOT_MODIFIED_BUDGET);

        long started = System.nanoTime();
        for (int i = 0; i < 5; i++) {
            read().andExpect(status().isOk());
        }
        log.info("30 x 60 gradebook read warm: {} ms per call", (System.nanoTime() - started) / 5_000_000);
    }

    private ResultActions read() throws Exception {
        return mvc.perform(get("/api/me/journal/gradebooks/{id}", fixture.gradebookId).with(fixture.ownerJwt()));
    }

    private double planCost(String sql, UUID teacherId) {
        String plan = new NamedParameterJdbcTemplate(jdbc).queryForObject("EXPLAIN (FORMAT JSON) " + sql,
                Map.of("semesterId", fixture.semester.getId(), "teacherId", teacherId == null ? new UUID(0, 0)
                                : teacherId,
                        "substituteSince", Date.valueOf(JournalFixture.TODAY.minusDays(14))), String.class);
        JsonNode root = json.readTree(plan);
        return root.get(0).get("Plan").get("Total Cost").asDouble();
    }

    private ResultActions mine(JwtRequestPostProcessor jwt) throws Exception {
        return mvc.perform(get("/api/me/journal/gradebooks").param("semesterId", fixture.semester.getId().toString())
                .with(jwt));
    }

    private long statements(Call call) throws Exception {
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

    @FunctionalInterface
    private interface Call {
        void run() throws Exception;
    }
}
