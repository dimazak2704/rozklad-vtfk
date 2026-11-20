package ua.vtc.rozklad.core.contingent;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.hasSize;
import static org.hamcrest.Matchers.nullValue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import jakarta.persistence.EntityManagerFactory;
import java.time.Instant;
import java.util.UUID;
import org.hibernate.SessionFactory;
import org.hibernate.stat.Statistics;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.web.context.WebApplicationContext;
import ua.vtc.rozklad.core.catalog.ApiTestSupport;
import ua.vtc.rozklad.core.support.CoreIntegrationTest;
import ua.vtc.rozklad.core.support.TestClock;
import ua.vtc.rozklad.core.support.TestJwts;

/**
 * {@code GET /api/me} for the role STUDENT (ROADMAP §5.2): {@code extensions.student} with today's group and
 * subgroups, within a budget of 3 statements; no key for staff or an unlinked student account.
 */
@CoreIntegrationTest
class MeStudentIT {

    /** The whole request: the teacher lookup of identity plus one statement of the student contributor. */
    private static final int ME_BUDGET = 3;
    private static final UUID ACCOUNT = UUID.fromString("b0000000-0000-4000-8000-000000000001");

    @Autowired
    private WebApplicationContext context;

    @Autowired
    private JdbcTemplate jdbc;

    @Autowired
    private TestClock clock;

    @Autowired
    private EntityManagerFactory entityManagerFactory;

    private MockMvc mvc;
    private StudentAccountFixture data;

    @BeforeEach
    void setUp() throws Exception {
        mvc = ApiTestSupport.mockMvc(context);
        data = StudentAccountFixture.create(mvc, jdbc, clock);
    }

    @AfterEach
    void cleanUp() {
        StudentAccountFixture.cleanUp(jdbc, clock);
    }

    @Test
    void aLinkedStudentSeesTodaysGroupAndSubgroupsWithinTheBudget() throws Exception {
        data.assignSubgroups();
        data.linkAccount(jdbc, ACCOUNT);

        Statistics statistics = entityManagerFactory.unwrap(SessionFactory.class).getStatistics();
        boolean enabled = statistics.isStatisticsEnabled();
        statistics.setStatisticsEnabled(true);
        statistics.clear();
        try {
            me().andExpect(status().isOk())
                    .andExpect(jsonPath("$.userId").value(ACCOUNT.toString()))
                    .andExpect(jsonPath("$.roles[0]").value("STUDENT"))
                    .andExpect(jsonPath("$.teacher").value(nullValue()))
                    .andExpect(jsonPath("$.extensions.student.id").value(data.student.toString()))
                    .andExpect(jsonPath("$.extensions.student.groupId").value(data.group.toString()))
                    .andExpect(jsonPath("$.extensions.student.groupCode").value("4КІ1"))
                    .andExpect(jsonPath("$.extensions.student.subgroups", hasSize(2)))
                    .andExpect(jsonPath("$.extensions.student.subgroups[0].disciplineId").value(nullValue()))
                    .andExpect(jsonPath("$.extensions.student.subgroups[0].number").value(1))
                    .andExpect(jsonPath("$.extensions.student.subgroups[1].disciplineId")
                            .value(data.english.toString()))
                    .andExpect(jsonPath("$.extensions.student.subgroups[1].number").value(2));
            assertThat(statistics.getPrepareStatementCount()).isLessThanOrEqualTo(ME_BUDGET);
        } finally {
            statistics.setStatisticsEnabled(enabled);
        }
    }

    @Test
    void outsideTheSemesterTheGroupStaysAndTheSubgroupsAreGone() throws Exception {
        data.assignSubgroups();
        data.linkAccount(jdbc, ACCOUNT);
        clock.stopAt(Instant.parse("2027-01-15T08:00:00Z"));

        me().andExpect(status().isOk())
                .andExpect(jsonPath("$.extensions.student.groupCode").value("4КІ1"))
                .andExpect(jsonPath("$.extensions.student.subgroups", hasSize(0)));
    }

    @Test
    void beforeEnrolmentTheStudentHasNoGroup() throws Exception {
        data.linkAccount(jdbc, ACCOUNT);
        clock.stopAt(Instant.parse("2026-08-20T08:00:00Z"));

        me().andExpect(status().isOk())
                .andExpect(jsonPath("$.extensions.student.id").value(data.student.toString()))
                .andExpect(jsonPath("$.extensions.student.groupId").value(nullValue()))
                .andExpect(jsonPath("$.extensions.student.groupCode").value(nullValue()))
                .andExpect(jsonPath("$.extensions.student.subgroups", hasSize(0)));
    }

    @Test
    void anUnlinkedStudentAccountAndStaffGetNoStudentKey() throws Exception {
        data.linkAccount(jdbc, ACCOUNT);

        mvc.perform(get("/api/me").with(TestJwts.user(UUID.randomUUID(), "student9", "STUDENT")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.roles[0]").value("STUDENT"))
                .andExpect(jsonPath("$.extensions").doesNotExist());
        mvc.perform(get("/api/me").with(TestJwts.teacher()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.extensions.student").doesNotExist());
        // той самий id, але без ролі STUDENT: працівник ніколи не бачить себе студентом (DEC-15)
        mvc.perform(get("/api/me").with(TestJwts.user(ACCOUNT, "mixed", "TEACHER")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.extensions.student").doesNotExist());
    }

    private ResultActions me() throws Exception {
        return mvc.perform(get("/api/me").with(TestJwts.user(ACCOUNT, "student1", "STUDENT")));
    }
}
