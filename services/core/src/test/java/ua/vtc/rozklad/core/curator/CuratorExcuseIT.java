package ua.vtc.rozklad.core.curator;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.endsWith;
import static org.hamcrest.Matchers.hasSize;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import jakarta.persistence.EntityManager;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.JwtRequestPostProcessor;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.context.WebApplicationContext;
import ua.vtc.rozklad.core.catalog.ApiTestSupport;
import ua.vtc.rozklad.core.support.CoreIntegrationTest;
import ua.vtc.rozklad.core.support.TestClock;
import ua.vtc.rozklad.core.support.TestJwts;

/**
 * Excuses (довідки) over HTTP: covered hours, overlap (adjacent days are fine), the student must be in the group,
 * dates and note validation, {@code If-Match} (428 / 409 / 400), an excuse follows the student into another group but
 * is changed only from the group it was entered in (and its personal note is shown only there and to the admin), and
 * the note never reaches the log.
 */
@CoreIntegrationTest
@ExtendWith(OutputCaptureExtension.class)
class CuratorExcuseIT {

    private static final String NOTE = "Довідка з лікарні №7, діагноз приватний";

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
    private UUID anna;
    private UUID bohdan;
    private UUID outsider;

    @BeforeEach
    void group() {
        clock.stopAt(CuratorFixture.NOW);
        mvc = ApiTestSupport.mockMvc(context);
        fixture = new CuratorFixture(transaction, entityManager, jdbc).create();
        List<UUID> students = fixture.students(fixture.group, 2);
        anna = students.get(0);
        bohdan = students.get(1);
        outsider = fixture.students(fixture.otherGroup, 1).getFirst();
    }

    @AfterEach
    void cleanUp() {
        clock.reset();
        fixture.cleanUp();
    }

    @Test
    void anExcuseMakesTheCoveredAbsencesExcused(CapturedOutput output) throws Exception {
        fixture.absent(fixture.stpBook, anna, day(10, 5), 1);
        fixture.absent(fixture.ndksBook, anna, day(10, 6), 2);
        fixture.absent(fixture.stpBook, anna, day(10, 8), 1);    // outside the excuse
        fixture.absent(fixture.stpBook, bohdan, day(10, 6), 1);  // another student

        create(fixture.curatorJwt(), anna, "2026-10-05", "2026-10-07", "MEDICAL", NOTE)
                .andExpect(status().isCreated())
                .andExpect(header().string(HttpHeaders.ETAG, "\"0\""))
                .andExpect(header().string(HttpHeaders.LOCATION, endsWith("/excuses/" + excuseId())))
                .andExpect(jsonPath("$.student.id").value(anna.toString()))
                .andExpect(jsonPath("$.groupId").value(fixture.group.getId().toString()))
                .andExpect(jsonPath("$.from").value("2026-10-05"))
                .andExpect(jsonPath("$.to").value("2026-10-07"))
                .andExpect(jsonPath("$.reason").value("MEDICAL"))
                .andExpect(jsonPath("$.note").value(NOTE))
                .andExpect(jsonPath("$.coveredHours").value(4))
                .andExpect(jsonPath("$.editable").value(true))
                .andExpect(jsonPath("$.createdBy").value("krentsin"))
                .andExpect(jsonPath("$.version").value(0));

        mvc.perform(get("/api/me/curator/students/" + anna + "/absences").with(fixture.curatorJwt()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.total.total").value(6))
                .andExpect(jsonPath("$.total.excused").value(4))
                .andExpect(jsonPath("$.total.unexcused").value(2))
                .andExpect(jsonPath("$.absences", hasSize(3)))
                .andExpect(jsonPath("$.absences[0].excusedBy").value("EXCUSE"))
                .andExpect(jsonPath("$.absences[0].excuseId").value(excuseId().toString()))
                .andExpect(jsonPath("$.absences[0].discipline.shortName").value("СТП"))
                .andExpect(jsonPath("$.absences[2].excused").value(false))
                .andExpect(jsonPath("$.excuses", hasSize(1)))
                .andExpect(jsonPath("$.excuses[0].coveredHours").value(4));
        mvc.perform(get("/api/me/curator/groups/" + fixture.group.getId() + "/excuses").with(fixture.curatorJwt()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items", hasSize(1)))
                .andExpect(jsonPath("$.items[0].coveredHours").value(4));
        assertThat(output.getAll()).contains("Excuse " + excuseId()).doesNotContain(NOTE);
    }

    @Test
    void excusesOfOneStudentNeverShareADayButMayTouch() throws Exception {
        create(fixture.curatorJwt(), anna, "2026-10-05", "2026-10-07", "MEDICAL", null)
                .andExpect(status().isCreated());
        UUID first = excuseId();

        create(fixture.curatorJwt(), anna, "2026-10-07", "2026-10-09", "FAMILY", null)
                .andExpect(status().isUnprocessableContent())
                .andExpect(jsonPath("$.code").value("EXCUSE_OVERLAP"))
                .andExpect(jsonPath("$.overlapping.id").value(first.toString()))
                .andExpect(jsonPath("$.overlapping.from").value("2026-10-05"));
        create(fixture.curatorJwt(), anna, "2026-10-01", "2026-10-31", "FAMILY", null)
                .andExpect(jsonPath("$.code").value("EXCUSE_OVERLAP"));
        create(fixture.curatorJwt(), anna, "2026-10-08", "2026-10-09", "FAMILY", null)
                .andExpect(status().isCreated());
        create(fixture.curatorJwt(), bohdan, "2026-10-05", "2026-10-07", "OFFICIAL", null)
                .andExpect(status().isCreated());
        // a change of an excuse may not grow into its neighbour either, but keeps its own days
        mvc.perform(put(path(first)).with(fixture.curatorJwt()).header(HttpHeaders.IF_MATCH, "\"0\"")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"from\": \"2026-10-05\", \"to\": \"2026-10-08\", \"reason\": \"MEDICAL\"}"))
                .andExpect(status().isUnprocessableContent())
                .andExpect(jsonPath("$.code").value("EXCUSE_OVERLAP"));
        mvc.perform(put(path(first)).with(fixture.curatorJwt()).header(HttpHeaders.IF_MATCH, "\"0\"")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"from\": \"2026-10-04\", \"to\": \"2026-10-07\", \"reason\": \"MEDICAL\"}"))
                .andExpect(status().isOk());
    }

    @Test
    void theStudentMustBeInTheGroupOnADayOfTheExcuse() throws Exception {
        create(fixture.curatorJwt(), outsider, "2026-10-05", "2026-10-05", "OTHER", null)
                .andExpect(status().isUnprocessableContent())
                .andExpect(jsonPath("$.code").value("EXCUSE_STUDENT_NOT_IN_GROUP"));
        create(fixture.curatorJwt(), UUID.randomUUID(), "2026-10-05", "2026-10-05", "OTHER", null)
                .andExpect(jsonPath("$.code").value("EXCUSE_STUDENT_NOT_IN_GROUP"));
        fixture.leave(anna, day(10, 15));
        create(fixture.curatorJwt(), anna, "2026-10-16", "2026-10-20", "OTHER", null)
                .andExpect(jsonPath("$.code").value("EXCUSE_STUDENT_NOT_IN_GROUP"));
        create(fixture.curatorJwt(), anna, "2026-10-14", "2026-10-20", "OTHER", null)
                .andExpect(status().isCreated());
    }

    @Test
    void invalidBodiesAre400() throws Exception {
        create(fixture.curatorJwt(), anna, "2026-10-07", "2026-10-05", "MEDICAL", null)
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("to"));
        create(fixture.curatorJwt(), anna, "2026-01-01", "2027-06-01", "MEDICAL", null)
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("to"));
        create(fixture.curatorJwt(), anna, "2026-10-05", "2026-10-05", "MEDICAL", "я".repeat(501))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("note"));
        mvc.perform(post("/api/me/curator/groups/" + fixture.group.getId() + "/excuses")
                        .with(fixture.curatorJwt()).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"studentId\": \"" + anna + "\", \"from\": \"2026-10-05\", \"to\": \"2026-10-05\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("reason"));
        mvc.perform(post("/api/me/curator/groups/" + fixture.group.getId() + "/excuses")
                        .with(fixture.curatorJwt()).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"studentId\": \"" + anna
                                + "\", \"from\": \"2026-10-05\", \"to\": \"2026-10-05\", \"reason\": \"FLU\"}"))
                .andExpect(status().isBadRequest());
        assertThat(jdbc.queryForObject("SELECT count(*) FROM curator_excuse", Long.class)).isZero();
    }

    @Test
    void changesNeedTheCurrentVersion() throws Exception {
        create(fixture.curatorJwt(), anna, "2026-10-05", "2026-10-07", "MEDICAL", "перша")
                .andExpect(status().isCreated());
        UUID id = excuseId();
        String body = "{\"from\": \"2026-10-05\", \"to\": \"2026-10-06\", \"reason\": \"FAMILY\", \"note\": \"  \"}";

        mvc.perform(put(path(id)).with(fixture.curatorJwt()).contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isPreconditionRequired())
                .andExpect(jsonPath("$.code").value("IF_MATCH_REQUIRED"));
        mvc.perform(put(path(id)).with(fixture.curatorJwt()).header(HttpHeaders.IF_MATCH, "\"x\"")
                        .contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isBadRequest());
        mvc.perform(put(path(id)).with(TestJwts.admin()).header(HttpHeaders.IF_MATCH, "\"0\"")
                        .contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.ETAG, "\"1\""))
                .andExpect(jsonPath("$.reason").value("FAMILY"))
                .andExpect(jsonPath("$.note").doesNotExist())
                .andExpect(jsonPath("$.updatedBy").value("admin"))
                .andExpect(jsonPath("$.createdBy").value("krentsin"))
                .andExpect(jsonPath("$.version").value(1));
        mvc.perform(put(path(id)).with(fixture.curatorJwt()).header(HttpHeaders.IF_MATCH, "\"0\"")
                        .contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("EXCUSE_CHANGED"));
        mvc.perform(delete(path(id)).with(fixture.curatorJwt()).header(HttpHeaders.IF_MATCH, "\"0\""))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("EXCUSE_CHANGED"));
        mvc.perform(delete(path(id)).with(fixture.curatorJwt()))
                .andExpect(status().isPreconditionRequired());
        mvc.perform(delete(path(id)).with(fixture.curatorJwt()).header(HttpHeaders.IF_MATCH, "W/\"1\""))
                .andExpect(status().isNoContent());
        mvc.perform(delete(path(id)).with(fixture.curatorJwt()).header(HttpHeaders.IF_MATCH, "\"1\""))
                .andExpect(status().isNotFound());
        assertThat(jdbc.queryForObject("SELECT count(*) FROM curator_excuse", Long.class)).isZero();
    }

    @Test
    void anExcuseFollowsTheStudentButIsChangedOnlyFromItsGroup() throws Exception {
        // the outsider studied in 4КІ2 until 15.10 and moved to 4КІ1; 4КІ2's curator entered a довідка for October
        jdbc.update("UPDATE student_membership SET valid_to = ?, end_reason = 'TRANSFER' WHERE student_id = ?",
                day(10, 15), outsider);
        jdbc.update("""
                INSERT INTO student_membership (id, student_id, group_id, valid_from, reason, created_at, updated_at,
                                                version)
                VALUES (gen_random_uuid(), ?, ?, ?, 'TRANSFER', now(), now(), 0)""", outsider, fixture.group.getId(),
                day(10, 16));
        create(fixture.otherCuratorJwt(), fixture.otherGroup.getId(), outsider, "2026-10-12", "2026-10-14", "MEDICAL",
                NOTE).andExpect(status().isCreated());
        UUID foreign = excuseId();

        // the new curator sees the dates and the reason, not the old group's personal note; the admin sees it
        mvc.perform(get("/api/me/curator/groups/" + fixture.group.getId() + "/excuses").with(fixture.curatorJwt()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items", hasSize(1)))
                .andExpect(jsonPath("$.items[0].id").value(foreign.toString()))
                .andExpect(jsonPath("$.items[0].reason").value("MEDICAL"))
                .andExpect(jsonPath("$.items[0].note").doesNotExist())
                .andExpect(jsonPath("$.items[0].editable").value(false));
        mvc.perform(get("/api/me/curator/students/" + outsider + "/absences").with(fixture.curatorJwt()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.excuses[0].id").value(foreign.toString()))
                .andExpect(jsonPath("$.excuses[0].note").doesNotExist());
        mvc.perform(get("/api/me/curator/groups/" + fixture.otherGroup.getId() + "/excuses")
                        .with(fixture.otherCuratorJwt()))
                .andExpect(jsonPath("$.items[0].note").value(NOTE));
        mvc.perform(get("/api/me/curator/groups/" + fixture.group.getId() + "/excuses").with(TestJwts.admin()))
                .andExpect(jsonPath("$.items[0].note").value(NOTE));
        mvc.perform(get("/api/me/curator/students/" + outsider + "/absences").with(TestJwts.admin()))
                .andExpect(jsonPath("$.excuses[0].note").value(NOTE));
        mvc.perform(put(path(foreign)).with(fixture.curatorJwt()).header(HttpHeaders.IF_MATCH, "\"0\"")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"from\": \"2026-10-12\", \"to\": \"2026-10-20\", \"reason\": \"MEDICAL\"}"))
                .andExpect(status().isNotFound());
        mvc.perform(delete(path(foreign)).with(fixture.curatorJwt()).header(HttpHeaders.IF_MATCH, "\"0\""))
                .andExpect(status().isNotFound());
        // and an overlapping one in the new group is refused: the student has one set of excuses
        create(fixture.curatorJwt(), outsider, "2026-10-14", "2026-10-17", "OTHER", null)
                .andExpect(jsonPath("$.code").value("EXCUSE_OVERLAP"));
    }

    private ResultActions create(JwtRequestPostProcessor caller, UUID student, String from, String to, String reason,
                                 String note) throws Exception {
        return create(caller, fixture.group.getId(), student, from, to, reason, note);
    }

    private ResultActions create(JwtRequestPostProcessor caller, UUID group, UUID student, String from, String to,
                                 String reason, String note) throws Exception {
        String noteJson = note == null ? "null" : "\"" + note + "\"";
        return mvc.perform(post("/api/me/curator/groups/" + group + "/excuses").with(caller)
                .contentType(MediaType.APPLICATION_JSON)
                .content("""
                        {"studentId": "%s", "from": "%s", "to": "%s", "reason": "%s", "note": %s}"""
                        .formatted(student, from, to, reason, noteJson)));
    }

    /** The latest excuse written. */
    private UUID excuseId() {
        return jdbc.queryForObject("SELECT id FROM curator_excuse ORDER BY created_at DESC, id DESC LIMIT 1",
                UUID.class);
    }

    private String path(UUID excuse) {
        return "/api/me/curator/groups/" + fixture.group.getId() + "/excuses/" + excuse;
    }

    private static LocalDate day(int month, int day) {
        return LocalDate.of(2026, month, day);
    }
}
