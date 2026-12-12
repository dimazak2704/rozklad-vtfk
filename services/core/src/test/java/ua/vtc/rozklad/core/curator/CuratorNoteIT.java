package ua.vtc.rozklad.core.curator;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.hasSize;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import jakarta.persistence.EntityManager;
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
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.context.WebApplicationContext;
import ua.vtc.rozklad.core.catalog.ApiTestSupport;
import ua.vtc.rozklad.core.catalog.StudentGroup;
import ua.vtc.rozklad.core.support.CoreIntegrationTest;
import ua.vtc.rozklad.core.support.TestClock;
import ua.vtc.rozklad.core.support.TestJwts;

/**
 * The curator's notes (C-05, DEC-22): the group's curator and the admin write, read, change and delete them with
 * {@code If-Match}; a teacher who owns a gradebook of the group gets 403, another curator and a stranger 404; the
 * notes stay with the group when its curator changes; the body never reaches the log.
 */
@CoreIntegrationTest
@ExtendWith(OutputCaptureExtension.class)
class CuratorNoteIT {

    private static final String SECRET = "Сімейні обставини, батьки просили не розголошувати";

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

    @BeforeEach
    void group() {
        clock.stopAt(CuratorFixture.NOW);
        mvc = ApiTestSupport.mockMvc(context);
        fixture = new CuratorFixture(transaction, entityManager, jdbc).create();
        student = fixture.students(fixture.group, 2).getFirst();
        otherStudent = fixture.students(fixture.otherGroup, 1).getFirst();
        // Погосян owns the СТП gradebook of 4КІ1 through the load, without curating the group
        fixture.schedule.load(fixture.semester, fixture.group, fixture.stp, 40, fixture.stranger);
    }

    @AfterEach
    void cleanUp() {
        clock.reset();
        fixture.cleanUp();
    }

    @Test
    void theCuratorWritesChangesAndDeletesANote(CapturedOutput output) throws Exception {
        MvcResult created = create(fixture.curatorJwt(), fixture.group, student, "  " + SECRET + "  ")
                .andExpect(status().isCreated())
                .andExpect(header().string(HttpHeaders.ETAG, "\"0\""))
                .andExpect(header().exists(HttpHeaders.LOCATION))
                .andExpect(jsonPath("$.body").value(SECRET))
                .andExpect(jsonPath("$.createdBy").value("Кренцін М.Д."))
                .andExpect(jsonPath("$.mine").value(true))
                .andExpect(jsonPath("$.version").value(0))
                .andReturn();
        UUID note = ApiTestSupport.id(created);

        mvc.perform(get(notesPath(fixture.group, student)).with(fixture.curatorJwt()))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andExpect(jsonPath("$.student.id").value(student.toString()))
                .andExpect(jsonPath("$.items", hasSize(1)))
                .andExpect(jsonPath("$.items[0].id").value(note.toString()));

        change(fixture.curatorJwt(), note, "\"0\"", "Оновлено після розмови")
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.ETAG, "\"1\""))
                .andExpect(jsonPath("$.body").value("Оновлено після розмови"));
        change(fixture.curatorJwt(), note, "\"0\"", "Застаріла версія")
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("CURATOR_NOTE_CHANGED"));
        change(fixture.curatorJwt(), note, null, "Без версії")
                .andExpect(status().isPreconditionRequired())
                .andExpect(jsonPath("$.code").value("IF_MATCH_REQUIRED"));
        mvc.perform(delete(notePath(fixture.group, note)).with(fixture.curatorJwt()).header(HttpHeaders.IF_MATCH, "0"))
                .andExpect(status().isConflict());
        mvc.perform(delete(notePath(fixture.group, note)).with(fixture.curatorJwt()).header(HttpHeaders.IF_MATCH, "1"))
                .andExpect(status().isNoContent());
        mvc.perform(get(notesPath(fixture.group, student)).with(fixture.curatorJwt()))
                .andExpect(jsonPath("$.items", hasSize(0)));

        assertThat(output.getAll()).doesNotContain(SECRET).doesNotContain("Оновлено після розмови");
    }

    @Test
    void theAdminReadsAndChangesTheCuratorsNotes() throws Exception {
        UUID note = ApiTestSupport.id(create(fixture.curatorJwt(), fixture.group, student, SECRET)
                .andExpect(status().isCreated()).andReturn());
        mvc.perform(get(notesPath(fixture.group, student)).with(TestJwts.admin()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items[0].body").value(SECRET))
                .andExpect(jsonPath("$.items[0].mine").value(false));
        change(TestJwts.admin(), note, "\"0\"", "Доповнено адміністратором")
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.updatedBy").value("Адміністратор"))
                .andExpect(jsonPath("$.createdBy").value("Кренцін М.Д."));
    }

    @Test
    void aTeacherOfTheGroupIsForbiddenAndOthersFindNothing() throws Exception {
        UUID note = ApiTestSupport.id(create(fixture.curatorJwt(), fixture.group, student, SECRET)
                .andExpect(status().isCreated()).andReturn());

        mvc.perform(get(notesPath(fixture.group, student)).with(fixture.strangerJwt()))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("CURATOR_NOTES_FORBIDDEN"));
        create(fixture.strangerJwt(), fixture.group, student, "Чужа нотатка").andExpect(status().isForbidden());
        change(fixture.strangerJwt(), note, "\"0\"", "Чужа зміна").andExpect(status().isForbidden());
        mvc.perform(delete(notePath(fixture.group, note)).with(fixture.strangerJwt()).header(HttpHeaders.IF_MATCH, "0"))
                .andExpect(status().isForbidden());

        JwtRequestPostProcessor nobody = TestJwts.user(UUID.fromString("a0000000-0000-4000-8000-0000000000c9"),
                "nobody", "TEACHER");
        for (JwtRequestPostProcessor jwt : List.of(fixture.otherCuratorJwt(), nobody)) {
            mvc.perform(get(notesPath(fixture.group, student)).with(jwt)).andExpect(status().isNotFound());
            change(jwt, note, "\"0\"", "Чужа зміна").andExpect(status().isNotFound());
        }
        mvc.perform(get(notesPath(UUID.randomUUID(), student)).with(fixture.strangerJwt()))
                .andExpect(status().isNotFound());
        assertThat(jdbc.queryForObject("SELECT count(*) FROM curator_note", Long.class)).isEqualTo(1);
    }

    @Test
    void notesBelongToTheirGroup() throws Exception {
        UUID note = ApiTestSupport.id(create(fixture.curatorJwt(), fixture.group, student, SECRET)
                .andExpect(status().isCreated()).andReturn());
        // a student who never was in the group, a note of another group through this group's path
        create(fixture.curatorJwt(), fixture.group, otherStudent, "Не мій студент")
                .andExpect(status().isNotFound());
        mvc.perform(get(notesPath(fixture.group, UUID.randomUUID())).with(fixture.curatorJwt()))
                .andExpect(status().isNotFound());
        UUID foreign = ApiTestSupport.id(create(fixture.otherCuratorJwt(), fixture.otherGroup, otherStudent, "Інша")
                .andExpect(status().isCreated()).andReturn());
        mvc.perform(put(notePath(fixture.group, foreign)).with(fixture.curatorJwt())
                        .header(HttpHeaders.IF_MATCH, "0").contentType(MediaType.APPLICATION_JSON)
                        .content("{\"body\": \"Підміна\"}"))
                .andExpect(status().isNotFound());

        // a new curator of the group inherits its notes; the former one loses them (DEC-22)
        jdbc.update("UPDATE student_group SET curator_teacher_id = ? WHERE id = ?", fixture.otherCurator.getId(),
                fixture.group.getId());
        mvc.perform(get(notesPath(fixture.group, student)).with(fixture.otherCuratorJwt()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items[0].id").value(note.toString()));
        mvc.perform(get(notesPath(fixture.group, student)).with(fixture.curatorJwt()))
                .andExpect(status().isNotFound());
    }

    @Test
    void aBlankOrLongNoteIsRefused() throws Exception {
        create(fixture.curatorJwt(), fixture.group, student, "   ")
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("body"));
        create(fixture.curatorJwt(), fixture.group, student, "я".repeat(2001))
                .andExpect(status().isBadRequest());
        create(fixture.curatorJwt(), fixture.group, student, "я".repeat(2000))
                .andExpect(status().isCreated());
    }

    private ResultActions create(JwtRequestPostProcessor jwt, StudentGroup group, UUID studentId, String body)
            throws Exception {
        return create(jwt, group.getId(), studentId, body);
    }

    private ResultActions create(JwtRequestPostProcessor jwt, UUID groupId, UUID studentId, String body)
            throws Exception {
        return mvc.perform(post(notesPath(groupId, studentId)).with(jwt).contentType(MediaType.APPLICATION_JSON)
                .content(json(body)));
    }

    private ResultActions change(JwtRequestPostProcessor jwt, UUID note, String ifMatch, String body)
            throws Exception {
        var request = put(notePath(fixture.group, note)).with(jwt).contentType(MediaType.APPLICATION_JSON)
                .content(json(body));
        if (ifMatch != null) {
            request.header(HttpHeaders.IF_MATCH, ifMatch);
        }
        return mvc.perform(request);
    }

    private static String json(String body) {
        return "{\"body\": \"" + body.replace("\"", "\\\"") + "\"}";
    }

    private String notesPath(StudentGroup group, UUID studentId) {
        return notesPath(group.getId(), studentId);
    }

    private static String notesPath(UUID groupId, UUID studentId) {
        return "/api/me/curator/groups/" + groupId + "/students/" + studentId + "/notes";
    }

    private static String notePath(StudentGroup group, UUID note) {
        return "/api/me/curator/groups/" + group.getId() + "/notes/" + note;
    }
}
