package ua.vtc.rozklad.core.curator;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.containsInAnyOrder;
import static org.hamcrest.Matchers.hasSize;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import jakarta.persistence.EntityManager;
import java.sql.Timestamp;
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
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.context.WebApplicationContext;
import ua.vtc.rozklad.core.catalog.ApiTestSupport;
import ua.vtc.rozklad.core.shared.domain.Ids;
import ua.vtc.rozklad.core.support.CoreIntegrationTest;
import ua.vtc.rozklad.core.support.TestClock;
import ua.vtc.rozklad.core.support.TestJwts;

/**
 * Group labels from the curator (C-05) through the journal's {@code JournalStudentLabels}: the label stands in every
 * gradebook of the group (their legend, revision and audit), changes carry {@code If-Match}, only usable STUDENT
 * labels and members of the group are accepted, a gradebook's own label stays read-only here, and a group without
 * gradebooks refuses labels.
 */
@CoreIntegrationTest
class CuratorGroupLabelIT {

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
    private UUID student;
    private UUID otherStudent;
    private UUID headman;
    private UUID ownLabel;
    private UUID foreignLabel;

    @BeforeEach
    void group() {
        clock.stopAt(CuratorFixture.NOW);
        mvc = ApiTestSupport.mockMvc(context);
        fixture = new CuratorFixture(transaction, entityManager, jdbc).create();
        student = fixture.students(fixture.group, 2).getFirst();
        otherStudent = fixture.students(fixture.otherGroup, 1).getFirst();
        headman = fixture.studentLabel("Староста", null, true);
        ownLabel = fixture.studentLabel("Потребує підтримки", fixture.curator.getId(), false);
        foreignLabel = fixture.studentLabel("Мітка Непийводи", fixture.otherCurator.getId(), false);
        jdbc.update("UPDATE journal_label SET active = false WHERE id = ?",
                fixture.studentLabel("Неактивна", null, false));
    }

    @AfterEach
    void cleanUp() {
        clock.reset();
        fixture.cleanUp();
    }

    @Test
    void theOptionsAreTheCollegesAndTheCuratorsOwnActiveLabels() throws Exception {
        mvc.perform(get(path()).with(fixture.curatorJwt()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.group.code").value("4КІ1"))
                .andExpect(jsonPath("$.options[*].name").value(containsInAnyOrder("Староста", "Потребує підтримки")))
                .andExpect(jsonPath("$.items", hasSize(0)));
        mvc.perform(get(path()).with(TestJwts.admin()))
                .andExpect(jsonPath("$.options[*].name").value(containsInAnyOrder("Староста")));
    }

    @Test
    void aGroupLabelStandsInEveryGradebookOfTheGroup() throws Exception {
        long stpRevision = revision(fixture.stpBook);
        long ndksRevision = revision(fixture.ndksBook);
        UUID label = ApiTestSupport.id(create(fixture.curatorJwt(), student, headman, null, null)
                .andExpect(status().isCreated())
                .andExpect(header().string(HttpHeaders.ETAG, "\"0\""))
                .andExpect(jsonPath("$.name").value("Староста"))
                .andExpect(jsonPath("$.groupWide").value(true))
                .andExpect(jsonPath("$.editable").value(true))
                .andExpect(jsonPath("$.validFrom").value(fixture.semester.getStartsOn().toString()))
                .andExpect(jsonPath("$.student.id").value(student.toString()))
                .andReturn());

        assertThat(revision(fixture.stpBook)).isEqualTo(stpRevision + 1);
        assertThat(revision(fixture.ndksBook)).isEqualTo(ndksRevision + 1);
        assertThat(jdbc.queryForList("""
                SELECT gradebook_id FROM journal_entry_audit
                WHERE op = 'CONFIG' AND student_id = ? AND actor = 'Кренцін М.Д.'""", UUID.class, student))
                .containsExactlyInAnyOrder(fixture.stpBook, fixture.ndksBook);

        // the gradebook (read by the curator) shows the label and its legend entry
        mvc.perform(get("/api/me/journal/gradebooks/" + fixture.ndksBook).with(fixture.curatorJwt()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.studentLabels[?(@.id == '%s')]".formatted(label)).exists())
                .andExpect(jsonPath("$.labels[?(@.id == '%s')].name".formatted(headman)).value("Староста"));

        mvc.perform(get(path()).with(fixture.curatorJwt()))
                .andExpect(jsonPath("$.items", hasSize(1)))
                .andExpect(jsonPath("$.items[0].id").value(label.toString()));

        change(fixture.curatorJwt(), label, "\"0\"", ownLabel, "2026-10-01", "2026-12-01")
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.ETAG, "\"1\""))
                .andExpect(jsonPath("$.name").value("Потребує підтримки"))
                .andExpect(jsonPath("$.validTo").value("2026-12-01"));
        change(fixture.curatorJwt(), label, "\"0\"", headman, null, null)
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("CURATOR_LABEL_CHANGED"));
        change(fixture.curatorJwt(), label, null, headman, null, null)
                .andExpect(status().isPreconditionRequired());

        mvc.perform(delete(path() + "/" + label).with(fixture.curatorJwt()).header(HttpHeaders.IF_MATCH, "0"))
                .andExpect(status().isConflict());
        mvc.perform(delete(path() + "/" + label).with(fixture.curatorJwt()).header(HttpHeaders.IF_MATCH, "1"))
                .andExpect(status().isNoContent());
        assertThat(jdbc.queryForObject("SELECT count(*) FROM journal_student_label", Long.class)).isZero();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM journal_entry_audit WHERE op = 'CONFIG'", Long.class))
                .isEqualTo(6);
        assertThat(revision(fixture.stpBook)).isEqualTo(stpRevision + 3);
    }

    @Test
    void onlyUsableLabelsMembersAndSaneDatesAreAccepted() throws Exception {
        create(fixture.curatorJwt(), student, foreignLabel, null, null)
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("labelId"));
        create(TestJwts.admin(), student, ownLabel, null, null)
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("labelId"));
        create(fixture.curatorJwt(), otherStudent, headman, null, null)
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("studentId"));
        create(fixture.curatorJwt(), student, headman, "2026-11-01", "2026-10-01")
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("validTo"));
        create(fixture.curatorJwt(), student, headman, "2027-03-01", null)
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("validFrom"));
        mvc.perform(post(path()).with(fixture.curatorJwt()).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"labelId\": \"%s\"}".formatted(headman)))
                .andExpect(status().isBadRequest());
        assertThat(jdbc.queryForObject("SELECT count(*) FROM journal_student_label", Long.class)).isZero();
    }

    @Test
    void aGroupWithoutGradebooksRefusesLabels() throws Exception {
        mvc.perform(post("/api/me/curator/groups/" + fixture.otherGroup.getId() + "/labels").with(TestJwts.admin())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"studentId\": \"%s\", \"labelId\": \"%s\"}".formatted(otherStudent, headman)))
                .andExpect(status().isUnprocessableContent())
                .andExpect(jsonPath("$.code").value("GROUP_LABEL_NO_GRADEBOOKS"));
    }

    @Test
    void aGradebooksOwnLabelIsListedReadOnly() throws Exception {
        UUID own = Ids.newId();
        Timestamp now = Timestamp.from(CuratorFixture.NOW);
        jdbc.update("""
                INSERT INTO journal_student_label (id, student_id, group_id, label_id, gradebook_id, valid_from,
                                                   created_at, updated_at, version)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0)""", own, student, fixture.group.getId(), headman,
                fixture.stpBook, fixture.semester.getStartsOn(), now, now);
        mvc.perform(get(path()).with(fixture.curatorJwt()))
                .andExpect(jsonPath("$.items[0].groupWide").value(false))
                .andExpect(jsonPath("$.items[0].editable").value(false))
                .andExpect(jsonPath("$.items[0].discipline.shortName").value("СТП"));
        change(fixture.curatorJwt(), own, "\"0\"", headman, null, null).andExpect(status().isNotFound());
        mvc.perform(delete(path() + "/" + own).with(fixture.curatorJwt()).header(HttpHeaders.IF_MATCH, "0"))
                .andExpect(status().isNotFound());
    }

    @Test
    void onlyTheCuratorAndTheAdminPutGroupLabels() throws Exception {
        fixture.schedule.load(fixture.semester, fixture.group, fixture.stp, 40, fixture.stranger);
        for (JwtRequestPostProcessor jwt : List.of(fixture.otherCuratorJwt(), fixture.strangerJwt())) {
            mvc.perform(get(path()).with(jwt)).andExpect(status().isNotFound());
            create(jwt, student, headman, null, null).andExpect(status().isNotFound());
        }
        create(TestJwts.admin(), student, headman, null, null)
                .andExpect(status().isCreated());
        assertThat(jdbc.queryForList("SELECT DISTINCT actor FROM journal_entry_audit WHERE op = 'CONFIG'",
                String.class)).containsExactly("Адміністратор");
    }

    private ResultActions create(JwtRequestPostProcessor jwt, UUID studentId, UUID labelId, String from, String to)
            throws Exception {
        return mvc.perform(post(path()).with(jwt).contentType(MediaType.APPLICATION_JSON).content("""
                {"studentId": "%s", "labelId": "%s", "validFrom": %s, "validTo": %s}"""
                .formatted(studentId, labelId, quoted(from), quoted(to))));
    }

    private ResultActions change(JwtRequestPostProcessor jwt, UUID id, String ifMatch, UUID labelId, String from,
                                 String to) throws Exception {
        var request = put(path() + "/" + id).with(jwt).contentType(MediaType.APPLICATION_JSON).content("""
                {"labelId": "%s", "validFrom": %s, "validTo": %s}""".formatted(labelId, quoted(from), quoted(to)));
        if (ifMatch != null) {
            request.header(HttpHeaders.IF_MATCH, ifMatch);
        }
        return mvc.perform(request);
    }

    private static String quoted(String value) {
        return value == null ? "null" : "\"" + value + "\"";
    }

    private long revision(UUID gradebookId) {
        return jdbc.queryForObject("SELECT revision FROM gradebook WHERE id = ?", Long.class, gradebookId);
    }

    private String path() {
        return "/api/me/curator/groups/" + fixture.group.getId() + "/labels";
    }
}
