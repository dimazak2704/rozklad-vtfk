package ua.vtc.rozklad.core.curator;

import static org.hamcrest.Matchers.hasSize;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import jakarta.persistence.EntityManager;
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
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.context.WebApplicationContext;
import ua.vtc.rozklad.core.catalog.ApiTestSupport;
import ua.vtc.rozklad.core.support.CoreIntegrationTest;
import ua.vtc.rozklad.core.support.TestClock;
import ua.vtc.rozklad.core.support.TestJwts;

/**
 * Who opens a group in the curator's views (C-01, DEC-05): its curator and the admin; another curator, a teacher
 * without a group and an unknown id all get the same 404 (existence is never leaked). {@code extensions.curatedGroups}
 * of {@code /api/me} lists the caller's own groups only.
 */
@CoreIntegrationTest
class CuratorAccessIT {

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
    private CuratorQueries queries;

    private MockMvc mvc;
    private CuratorFixture fixture;
    private UUID student;
    private UUID excuse;

    @BeforeEach
    void groups() throws Exception {
        clock.stopAt(CuratorFixture.NOW);
        mvc = ApiTestSupport.mockMvc(context);
        fixture = new CuratorFixture(transaction, entityManager, jdbc).create();
        List<UUID> students = fixture.students(fixture.group, 2);
        fixture.students(fixture.otherGroup, 1);
        student = students.getFirst();
        excuse = ApiTestSupport.id(mvc.perform(post(groupPath(fixture.group.getId()) + "/excuses")
                        .with(fixture.curatorJwt()).contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"studentId": "%s", "from": "2026-10-05", "to": "2026-10-06", "reason": "MEDICAL"}"""
                                .formatted(student)))
                .andExpect(status().isCreated()).andReturn());
    }

    @AfterEach
    void cleanUp() {
        clock.reset();
        fixture.cleanUp();
    }

    @Test
    void theCuratorSeesOnlyTheOwnGroupAndTheAdminSeesEveryActiveGroup() throws Exception {
        mvc.perform(get("/api/me/curator/groups").with(fixture.curatorJwt()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$", hasSize(1)))
                .andExpect(jsonPath("$[0].id").value(fixture.group.getId().toString()))
                .andExpect(jsonPath("$[0].code").value("4КІ1"))
                .andExpect(jsonPath("$[0].studentCount").value(2))
                .andExpect(jsonPath("$[0].mine").value(true))
                .andExpect(jsonPath("$[0].curator.shortName").value("Кренцін М.Д."));
        mvc.perform(get("/api/me/curator/groups").with(TestJwts.admin()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$", hasSize(2)))
                .andExpect(jsonPath("$[0].code").value("4КІ1"))
                .andExpect(jsonPath("$[0].mine").value(false))
                .andExpect(jsonPath("$[1].code").value("4КІ2"))
                .andExpect(jsonPath("$[1].studentCount").value(1));
        mvc.perform(get("/api/me/curator/groups").with(fixture.strangerJwt()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$", hasSize(0)));
        jdbc.update("UPDATE student_group SET active = false WHERE id = ?", fixture.group.getId());
        mvc.perform(get("/api/me/curator/groups").with(fixture.curatorJwt()))
                .andExpect(jsonPath("$", hasSize(0)));
    }

    @Test
    void anotherCuratorAndAStrangerGetTheSame404AsForAnUnknownGroup() throws Exception {
        UUID group = fixture.group.getId();
        for (JwtRequestPostProcessor caller : List.of(fixture.otherCuratorJwt(), fixture.strangerJwt())) {
            for (MockHttpServletRequestBuilder request : List.of(
                    get(groupPath(group) + "/overview"),
                    get(groupPath(group) + "/attendance"),
                    get(groupPath(group) + "/excuses"),
                    get("/api/me/curator/students/" + student + "/absences"),
                    post(groupPath(group) + "/excuses").contentType(MediaType.APPLICATION_JSON).content("""
                            {"studentId": "%s", "from": "2026-11-02", "to": "2026-11-02", "reason": "OTHER"}"""
                            .formatted(student)),
                    put(groupPath(group) + "/excuses/" + excuse).header(HttpHeaders.IF_MATCH, "\"0\"")
                            .contentType(MediaType.APPLICATION_JSON).content("""
                                    {"from": "2026-10-05", "to": "2026-10-07", "reason": "MEDICAL"}"""),
                    delete(groupPath(group) + "/excuses/" + excuse).header(HttpHeaders.IF_MATCH, "\"0\""))) {
                mvc.perform(request.with(caller))
                        .andExpect(status().isNotFound())
                        .andExpect(jsonPath("$.type").value("urn:rozklad:problem:not-found"));
            }
        }
        mvc.perform(get(groupPath(UUID.randomUUID()) + "/overview").with(fixture.curatorJwt()))
                .andExpect(status().isNotFound());
        mvc.perform(get("/api/me/curator/students/" + UUID.randomUUID() + "/absences").with(fixture.curatorJwt()))
                .andExpect(status().isNotFound());
        org.assertj.core.api.Assertions.assertThat(jdbc.queryForObject(
                "SELECT count(*) FROM curator_excuse WHERE version = 0", Long.class)).isEqualTo(1);
    }

    @Test
    void theAdminOpensAnyGroupAndStudent() throws Exception {
        mvc.perform(get(groupPath(fixture.group.getId()) + "/overview").with(TestJwts.admin()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.group.code").value("4КІ1"));
        mvc.perform(get("/api/me/curator/students/" + student + "/absences").with(TestJwts.admin()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.group.code").value("4КІ1"));
        mvc.perform(get(groupPath(fixture.group.getId()) + "/excuses").with(TestJwts.admin()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items[0].editable").value(true));
    }

    @Test
    void meListsTheCallersCuratedGroups() throws Exception {
        mvc.perform(get("/api/me").with(fixture.curatorJwt()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.extensions.curatedGroups", hasSize(1)))
                .andExpect(jsonPath("$.extensions.curatedGroups[0].id").value(fixture.group.getId().toString()))
                .andExpect(jsonPath("$.extensions.curatedGroups[0].code").value("4КІ1"));
        mvc.perform(get("/api/me").with(fixture.strangerJwt()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.extensions.curatedGroups").doesNotExist());
        mvc.perform(get("/api/me").with(TestJwts.admin()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.extensions.curatedGroups").doesNotExist());
        mvc.perform(get("/api/me").with(TestJwts.user(UUID.randomUUID(), "student9", "STUDENT")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.extensions.curatedGroups").doesNotExist());
    }

    @Test
    void theReadApiAnswersOtherModules() {
        org.assertj.core.api.Assertions.assertThat(queries.curatedGroups(fixture.curator.getId()))
                .containsExactly(new CuratedGroup(fixture.group.getId(), "4КІ1", 4));
        org.assertj.core.api.Assertions.assertThat(queries.curatedGroups(fixture.stranger.getId())).isEmpty();
        org.assertj.core.api.Assertions.assertThat(queries.excuseRanges(fixture.group.getId(),
                        java.time.LocalDate.of(2026, 10, 6), java.time.LocalDate.of(2026, 10, 31)))
                .singleElement()
                .satisfies(range -> {
                    org.assertj.core.api.Assertions.assertThat(range.id()).isEqualTo(excuse);
                    org.assertj.core.api.Assertions.assertThat(range.studentId()).isEqualTo(student);
                    org.assertj.core.api.Assertions.assertThat(range.reason()).isEqualTo(ExcuseReason.MEDICAL);
                });
        org.assertj.core.api.Assertions.assertThat(queries.excuseRanges(fixture.group.getId(),
                java.time.LocalDate.of(2026, 10, 7), java.time.LocalDate.of(2026, 10, 31))).isEmpty();
        org.assertj.core.api.Assertions.assertThat(queries.excuseRanges(fixture.otherGroup.getId(),
                java.time.LocalDate.of(2026, 9, 1), java.time.LocalDate.of(2026, 12, 30))).isEmpty();
        org.assertj.core.api.Assertions.assertThatThrownBy(() -> queries.excuseRanges(fixture.group.getId(),
                        java.time.LocalDate.of(2026, 10, 31), java.time.LocalDate.of(2026, 10, 1)))
                .isInstanceOf(IllegalArgumentException.class);
        org.assertj.core.api.Assertions.assertThat(queries.ruleSet().absenceWarnHours()).isEqualTo(20);
    }

    private static String groupPath(UUID groupId) {
        return "/api/me/curator/groups/" + groupId;
    }
}
