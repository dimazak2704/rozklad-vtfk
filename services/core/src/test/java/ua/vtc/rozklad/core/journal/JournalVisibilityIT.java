package ua.vtc.rozklad.core.journal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.nullValue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import jakarta.persistence.EntityManager;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.JwtRequestPostProcessor;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.context.WebApplicationContext;
import tools.jackson.databind.json.JsonMapper;
import ua.vtc.rozklad.core.catalog.ApiTestSupport;
import ua.vtc.rozklad.core.support.CoreIntegrationTest;
import ua.vtc.rozklad.core.support.TestClock;
import ua.vtc.rozklad.core.support.TestJwts;

/**
 * The write side of what students see (ROADMAP 1-9, DEC-14, DEC-16): a cell batch makes a comment public, keeps,
 * hides and resets the flag with an audit row each time, refuses a public comment without a comment, a restore
 * brings the flag back; the dictionaries keep {@code excused} (absence marks only) and {@code visibleToStudent}; the
 * new audit sources IMPORT and AI_ASSISTED are accepted.
 */
@CoreIntegrationTest
class JournalVisibilityIT {

    private static final LocalDate THURSDAY = LocalDate.of(2026, 11, 19);
    private static final String ADMIN_MARKS = "/api/admin/journal/marks";
    private static final String MY_MARKS = "/api/me/journal/marks";
    private static final String MY_LABELS = "/api/me/journal/labels";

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
    private JsonMapper json;

    private MockMvc mvc;
    private JournalFixture fixture;
    private List<UUID> students;
    private JournalColumn thursday;

    @BeforeEach
    void gradebook() {
        clock.stopAt(JournalFixture.NOW);
        mvc = ApiTestSupport.mockMvc(context);
        fixture = new JournalFixture(transaction, entityManager, jdbc).create();
        students = fixture.students(2, fixture.semester.getStartsOn());
        thursday = fixture.lesson(THURSDAY, 1, 0, fixture.owner, null);
    }

    @AfterEach
    void cleanUp() {
        clock.reset();
        fixture.cleanUp();
    }

    @Test
    void aPublicCommentIsWrittenKeptHiddenAndResetWithAnAuditRowEachTime() throws Exception {
        batch("GRID", op(0, "\"grade\":5,\"comment\":\"Гарна робота\",\"commentPublic\":true"))
                .andExpect(jsonPath("$.results[0].status").value("APPLIED"))
                .andExpect(jsonPath("$.results[0].entry.commentPublic").value(true));
        assertThat(commentPublic(0)).isTrue();
        assertThat(lastAudit(0)).isEqualTo("CREATE:true");
        // the teacher's gradebook read carries the flag too (the grid shows it)
        mvc.perform(get("/api/me/journal/gradebooks/{id}", fixture.gradebookId).with(fixture.ownerJwt()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.entries[0].commentPublic").value(true));

        // a new text keeps the flag
        batch("GRID", op(0, "\"comment\":\"Гарна робота, без помилок\""))
                .andExpect(jsonPath("$.results[0].status").value("APPLIED"));
        assertThat(commentPublic(0)).isTrue();

        // only the flag changes: still a change, audited
        long audits = fixture.auditRows();
        batch("GRID", op(0, "\"commentPublic\":false"))
                .andExpect(jsonPath("$.results[0].status").value("APPLIED"));
        assertThat(commentPublic(0)).isFalse();
        assertThat(fixture.auditRows()).isEqualTo(audits + 1);
        assertThat(lastAudit(0)).isEqualTo("UPDATE:null");

        batch("GRID", op(0, "\"commentPublic\":true"));
        assertThat(commentPublic(0)).isTrue();
        // the comment goes, the flag goes with it
        batch("GRID", op(0, "\"comment\":\"\""))
                .andExpect(jsonPath("$.results[0].status").value("APPLIED"));
        assertThat(jdbc.queryForObject("SELECT comment_public FROM journal_entry WHERE student_id = ?",
                Boolean.class, students.get(0))).isFalse();
    }

    @Test
    void aPublicFlagWithoutACommentIsRejected() throws Exception {
        batch("GRID", op(0, "\"grade\":4"));

        batch("GRID", op(0, "\"commentPublic\":true"))
                .andExpect(jsonPath("$.results[0].status").value("REJECTED"))
                .andExpect(jsonPath("$.results[0].problem.code").value("COMMENT_PUBLIC_WITHOUT_COMMENT"))
                .andExpect(jsonPath("$.results[0].problem.detail")
                        .value("Студент може бачити лише коментар: спершу напишіть його."));
        batch("GRID", op(1, "\"comment\":\"\",\"commentPublic\":true"))
                .andExpect(jsonPath("$.results[0].problem.code").value("COMMENT_PUBLIC_WITHOUT_COMMENT"));
        assertThat(commentPublic(0)).isFalse();
        // a hidden flag on an empty cell writes nothing
        batch("GRID", op(1, "\"commentPublic\":false"))
                .andExpect(jsonPath("$.results[0].status").value("APPLIED"))
                .andExpect(jsonPath("$.results[0].entry").value(nullValue()));
        assertThat(fixture.entries()).isEqualTo(1);
    }

    @Test
    void aRestoreBringsBackTheVisibilityOfTheComment() throws Exception {
        batch("GRID", op(0, "\"comment\":\"Перевірте задачу 3\",\"commentPublic\":true"));
        batch("GRID", op(0, "\"commentPublic\":false"));
        UUID hideRow = jdbc.queryForObject("""
                SELECT id FROM journal_entry_audit WHERE gradebook_id = ? AND op = 'UPDATE'
                ORDER BY at DESC, id DESC LIMIT 1""", UUID.class, fixture.gradebookId);

        mvc.perform(post("/api/me/journal/gradebooks/{id}/history/{auditId}/restore", fixture.gradebookId,
                        hideRow).with(fixture.ownerJwt()).contentType(MediaType.APPLICATION_JSON).content("{}"))
                .andExpect(status().isOk());

        assertThat(commentPublic(0)).isTrue();
    }

    @Test
    void importAndAiAssistedSourcesAreAudited() throws Exception {
        batch("IMPORT", op(0, "\"grade\":3")).andExpect(jsonPath("$.results[0].status").value("APPLIED"));
        batch("AI_ASSISTED", op(1, "\"grade\":4")).andExpect(jsonPath("$.results[0].status").value("APPLIED"));

        assertThat(jdbc.queryForList("SELECT source FROM journal_entry_audit WHERE gradebook_id = ? ORDER BY at, "
                + "source", String.class, fixture.gradebookId)).containsExactlyInAnyOrder("IMPORT", "AI_ASSISTED");
    }

    @Test
    void anExcusedMarkIsAnAbsenceAndKeepsItsFlagUntilItStopsBeingOne() throws Exception {
        send(TestJwts.admin(), post(ADMIN_MARKS), "{\"code\":\"нп\",\"meaning\":\"Поважна причина\",\"excused\":true}")
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("excused"))
                .andExpect(jsonPath("$.errors[0].message")
                        .value("Поважною причиною може бути лише позначка пропуску."));

        UUID id = id(send(TestJwts.admin(), post(ADMIN_MARKS),
                "{\"code\":\"нп\",\"meaning\":\"Поважна причина\",\"absence\":true,\"excused\":true}")
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.excused").value(true))
                .andReturn());
        // a client that does not know the flag leaves it as it is
        send(TestJwts.admin(), put(ADMIN_MARKS + "/" + id),
                "{\"code\":\"нп\",\"meaning\":\"Поважна причина (довідка)\",\"absence\":true,\"version\":0}")
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.excused").value(true));
        send(TestJwts.admin(), put(ADMIN_MARKS + "/" + id),
                "{\"code\":\"нп\",\"meaning\":\"Не пропуск\",\"absence\":false,\"version\":1}")
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.excused").value(false));
        send(TestJwts.admin(), put(ADMIN_MARKS + "/" + id),
                "{\"code\":\"нп\",\"meaning\":\"Поважна причина\",\"absence\":true,\"version\":2}")
                .andExpect(jsonPath("$.excused").value(false));

        // a teacher's own mark, defaults off
        send(fixture.ownerJwt(), post(MY_MARKS), "{\"code\":\"нб\",\"meaning\":\"Відсутній\",\"absence\":true}")
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.excused").value(false));
    }

    @Test
    void aLabelIsHiddenFromStudentsUntilFlaggedAndKeepsTheFlagOnEdits() throws Exception {
        send(fixture.ownerJwt(), post(MY_LABELS), "{\"target\":\"CELL\",\"name\":\"Чернетка\",\"meaning\":\"Для себе\"}")
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.visibleToStudent").value(false));
        UUID id = id(send(fixture.ownerJwt(), post(MY_LABELS),
                "{\"target\":\"CELL\",\"name\":\"Перездача\",\"meaning\":\"Перескладено\",\"visibleToStudent\":true}")
                .andExpect(jsonPath("$.visibleToStudent").value(true))
                .andReturn());
        send(fixture.ownerJwt(), put(MY_LABELS + "/" + id),
                "{\"target\":\"CELL\",\"name\":\"Перездача\",\"meaning\":\"Перескладено вдруге\",\"version\":0}")
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.visibleToStudent").value(true));
        send(fixture.ownerJwt(), put(MY_LABELS + "/" + id),
                "{\"target\":\"CELL\",\"name\":\"Перездача\",\"meaning\":\"Перескладено\",\"visibleToStudent\":false,"
                        + "\"version\":1}")
                .andExpect(jsonPath("$.visibleToStudent").value(false));
        assertThat(jdbc.queryForObject("SELECT visible_to_student FROM journal_label WHERE id = ?", Boolean.class,
                id)).isFalse();
    }

    private boolean commentPublic(int student) {
        return Boolean.TRUE.equals(jdbc.queryForObject("""
                SELECT comment_public FROM journal_entry WHERE column_id = ? AND student_id = ?""", Boolean.class,
                thursday.getId(), students.get(student)));
    }

    /** {@code op:after.commentPublic} of the cell's latest audit row. */
    private String lastAudit(int student) {
        return jdbc.queryForObject("""
                SELECT op || ':' || coalesce(after ->> 'commentPublic', 'null') FROM journal_entry_audit
                WHERE column_id = ? AND student_id = ? ORDER BY at DESC, id DESC LIMIT 1""", String.class,
                thursday.getId(), students.get(student));
    }

    private String op(int student, String fields) {
        return "{\"opId\":\"%s\",\"columnId\":\"%s\",\"studentId\":\"%s\",%s}".formatted(UUID.randomUUID(),
                thursday.getId(), students.get(student), fields);
    }

    private ResultActions batch(String source, String... ops) throws Exception {
        return mvc.perform(post("/api/me/journal/gradebooks/{id}/entries/batch", fixture.gradebookId)
                        .with(fixture.ownerJwt()).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"atomic\":false,\"source\":\"%s\",\"ops\":[%s]}".formatted(source,
                                String.join(",", ops))))
                .andExpect(status().isOk());
    }

    private ResultActions send(JwtRequestPostProcessor user, MockHttpServletRequestBuilder request, String body)
            throws Exception {
        return mvc.perform(request.with(user).contentType(MediaType.APPLICATION_JSON).content(body));
    }

    private UUID id(MvcResult result) throws Exception {
        return UUID.fromString(json.readTree(result.getResponse().getContentAsString()).get("id").asString());
    }
}
