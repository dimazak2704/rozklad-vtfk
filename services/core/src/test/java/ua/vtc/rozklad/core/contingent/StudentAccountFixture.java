package ua.vtc.rozklad.core.contingent;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;
import static ua.vtc.rozklad.core.catalog.ApiTestSupport.id;

import java.time.Instant;
import java.util.UUID;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.test.web.servlet.request.MockMvcRequestBuilders;
import ua.vtc.rozklad.core.catalog.ApiTestSupport;
import ua.vtc.rozklad.core.support.TestClock;
import ua.vtc.rozklad.core.support.TestJwts;

/**
 * Data of the student-role ITs, built through the admin API: semester 2026-09-01..2026-12-30, group 4КІ1 with
 * subgroups 1 and 2, the discipline «Іноземна мова» and one enrolled student with a generated name. The clock stands
 * at 2026-11-20 10:00 Kyiv. {@link #cleanUp} restores the reference data.
 */
public final class StudentAccountFixture {

    public static final Instant NOW = Instant.parse("2026-11-20T08:00:00Z");

    public final UUID semester;
    public final UUID group;
    public final UUID english;
    public final UUID student;

    private final MockMvc mvc;

    private StudentAccountFixture(MockMvc mvc, UUID semester, UUID group, UUID english, UUID student) {
        this.mvc = mvc;
        this.semester = semester;
        this.group = group;
        this.english = english;
        this.student = student;
    }

    public static StudentAccountFixture create(MockMvc mvc, JdbcTemplate jdbc, TestClock clock) throws Exception {
        clock.stopAt(NOW);
        jdbc.execute("TRUNCATE student CASCADE");
        UUID semester = id(post(mvc, "/api/admin/semesters",
                "{\"number\":1,\"startsOn\":\"2026-09-01\",\"endsOn\":\"2026-12-30\"}").andReturn());
        post(mvc, "/api/admin/specialties", "{\"letters\":\"КІ\",\"name\":\"Комп’ютерна інженерія\"}");
        UUID group = id(post(mvc, "/api/admin/groups", "{\"code\":\"4КІ1\"}").andReturn());
        post(mvc, "/api/admin/groups/" + group + "/subgroups", "{\"number\":1}");
        post(mvc, "/api/admin/groups/" + group + "/subgroups", "{\"number\":2}");
        UUID english = id(post(mvc, "/api/admin/disciplines",
                "{\"name\":\"Іноземна мова\",\"shortName\":\"Ін.мова\"}").andReturn());
        UUID student = UUID.fromString(ApiTestSupport.<String>read(
                post(mvc, "/api/admin/groups/" + group + "/students", """
                        {"lastName":"Зразкова","firstName":"Ніна","enrolledOn":"2026-09-01"}
                        """).andExpect(status().isCreated()).andReturn(), "$.student.id"));
        return new StudentAccountFixture(mvc, semester, group, english, student);
    }

    /** Default subgroup 1 and subgroup 2 for «Іноземна мова» for the whole semester. */
    public void assignSubgroups() throws Exception {
        mvc.perform(put("/api/admin/groups/{id}/student-subgroups", group).param("semesterId", semester.toString())
                        .with(TestJwts.admin()).contentType(MediaType.APPLICATION_JSON).content("""
                                {"items":[{"studentId":"%s","subgroupNumber":1},
                                          {"studentId":"%s","disciplineId":"%s","subgroupNumber":2}]}
                                """.formatted(student, student, english)))
                .andExpect(status().isOk());
    }

    /** Another student without a group (generated name); returns the id. */
    public UUID anotherStudent(String lastName, String firstName) throws Exception {
        return UUID.fromString(ApiTestSupport.<String>read(post(mvc, "/api/admin/students", """
                {"lastName":"%s","firstName":"%s"}
                """.formatted(lastName, firstName)).andExpect(status().isCreated()).andReturn(), "$.student.id"));
    }

    /** Links the account directly in the database (the API needs {@code auth}). */
    public void linkAccount(JdbcTemplate jdbc, UUID accountId) {
        jdbc.update("UPDATE student SET account_id = ? WHERE id = ?", accountId, student);
    }

    public static void cleanUp(JdbcTemplate jdbc, TestClock clock) {
        clock.reset();
        jdbc.execute("TRUNCATE student CASCADE");
        ApiTestSupport.cleanDatabase(jdbc);
    }

    private static ResultActions post(MockMvc mvc, String path, String json) throws Exception {
        return mvc.perform(MockMvcRequestBuilders.post(path)
                .with(TestJwts.admin()).contentType(MediaType.APPLICATION_JSON).content(json));
    }
}
