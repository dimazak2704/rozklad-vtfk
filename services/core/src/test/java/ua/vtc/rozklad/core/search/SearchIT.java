package ua.vtc.rozklad.core.search;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.hasSize;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.jayway.jsonpath.JsonPath;
import jakarta.persistence.EntityManager;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.Callable;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpHeaders;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.JwtRequestPostProcessor;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.context.WebApplicationContext;
import ua.vtc.rozklad.contracts.LessonKind;
import ua.vtc.rozklad.core.catalog.ApiTestSupport;
import ua.vtc.rozklad.core.catalog.StudentGroup;
import ua.vtc.rozklad.core.catalog.Teacher;
import ua.vtc.rozklad.core.contingent.MembershipReason;
import ua.vtc.rozklad.core.contingent.Student;
import ua.vtc.rozklad.core.contingent.StudentMembership;
import ua.vtc.rozklad.core.curator.CuratorFixture;
import ua.vtc.rozklad.core.journal.JournalColumn;
import ua.vtc.rozklad.core.journal.JournalColumn.LessonLink;
import ua.vtc.rozklad.core.shared.security.Roles;
import ua.vtc.rozklad.core.support.CoreIntegrationTest;
import ua.vtc.rozklad.core.support.StatementCounter;
import ua.vtc.rozklad.core.support.TestClock;
import ua.vtc.rozklad.core.support.TestJwts;
import ua.vtc.rozklad.core.timetable.LessonOrigin;

/**
 * The private search over HTTP (P-06): the scope of every role (curator, owner teacher, a teacher with no journals,
 * an administrator, a student), the keyboard-layout and group-code readings, validation, {@code no-store}, the SQL
 * budgets and the {@code V2_103} prefix index. All names are generated test data.
 */
@CoreIntegrationTest
class SearchIT {

    private static final long TEACHER_BUDGET = 4;
    private static final long ADMIN_BUDGET = 1;
    private static final long STUDENT_BUDGET = 2;
    private static final UUID STUDENT_ACCOUNT = UUID.fromString("a0000000-0000-4000-8000-0000000003a1");
    private static final UUID LONELY_ACCOUNT = UUID.fromString("a0000000-0000-4000-8000-0000000003a2");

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
    /** 4КІ1, curated by the default teacher token (Кренцін). */
    private UUID mine1;
    private UUID mine2;
    private UUID notKo;
    /** 4КІ2: its СТП gradebook is owned by the stranger through a pair of their own. */
    private UUID other;
    private UUID otherBook;

    @BeforeEach
    void data() {
        clock.stopAt(CuratorFixture.NOW);
        mvc = ApiTestSupport.mockMvc(context);
        fixture = new CuratorFixture(transaction, entityManager, jdbc).create();
        mine1 = student("Коштестенко", "Олег", fixture.group);
        mine2 = student("Конструктенко", "Марія", fixture.group);
        notKo = student("Об'єктенко", "Ніна", fixture.group);
        other = student("Кормоденко", "Ігор", fixture.otherGroup);
        otherBook = fixture.gradebook(fixture.otherGroup, fixture.stp);
        ownedBy(otherBook, fixture.stranger);
        fixture.schedule.teacher("Самотній С.С.", "Самотній", LONELY_ACCOUNT, null);
    }

    @AfterEach
    void cleanUp() {
        clock.reset();
        fixture.cleanUp();
    }

    @Test
    void theCuratorFindsTheGroupsGradebooksAndStudentsButNoOtherGroup() throws Exception {
        String body = search("/api/me/search", "ко", fixture.curatorJwt())
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andReturn().getResponse().getContentAsString();
        List<String> students = JsonPath.read(body, "$[?(@.type == 'STUDENT')].id");
        assertThat(students).containsExactly(mine2.toString(), mine1.toString());
        assertThat(body).doesNotContain(other.toString());
        assertThat(JsonPath.<List<String>>read(body, "$[?(@.type == 'STUDENT')].url")).containsExactly(
                "/me/curator/" + fixture.group.getId() + "/students/" + mine2,
                "/me/curator/" + fixture.group.getId() + "/students/" + mine1);
        assertThat(JsonPath.<List<String>>read(body, "$[?(@.type == 'STUDENT')].sublabel"))
                .containsOnly("4КІ1");
        // «Налагодження комп'ютерних систем»: a word of the discipline starts with «ко»
        assertThat(JsonPath.<List<String>>read(body, "$[?(@.type == 'GRADEBOOK')].id"))
                .containsExactly(fixture.ndksBook.toString());
        assertThat(JsonPath.<List<String>>read(body, "$[?(@.type == 'GRADEBOOK')].hint")).containsExactly("куратор");

        search("/api/me/search", "сучасні", fixture.curatorJwt())
                .andExpect(jsonPath("$", hasSize(1)))
                .andExpect(jsonPath("$[0].type").value("GRADEBOOK"))
                .andExpect(jsonPath("$[0].id").value(fixture.stpBook.toString()))
                .andExpect(jsonPath("$[0].label").value("Сучасні технології проєктування"))
                .andExpect(jsonPath("$[0].sublabel").value("4КІ1"))
                .andExpect(jsonPath("$[0].url").value("/me/journal/" + fixture.stpBook));
    }

    @Test
    void theOwnerFindsOnlyTheStudentsOfTheGroupTheyTeach() throws Exception {
        String body = search("/api/me/search", "ко", fixture.strangerJwt()).andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString();
        assertThat(JsonPath.<List<String>>read(body, "$[?(@.type == 'STUDENT')].id"))
                .containsExactly(other.toString());
        assertThat(JsonPath.<List<String>>read(body, "$[?(@.type == 'STUDENT')].url"))
                .containsExactly("/me/journal/" + otherBook + "?student=" + other);

        // Latin look-alikes read as a group code; the owner gets no hint
        search("/api/me/search", "4ki2", fixture.strangerJwt())
                .andExpect(jsonPath("$", hasSize(1)))
                .andExpect(jsonPath("$[0].id").value(otherBook.toString()))
                .andExpect(jsonPath("$[0].hint").doesNotExist());
        search("/api/me/search", "4кі1", fixture.strangerJwt()).andExpect(jsonPath("$", hasSize(0)));
    }

    @Test
    void aStudentWhoLeftBeforeTheSemesterIsOutOfScope() throws Exception {
        jdbc.update("UPDATE student_membership SET valid_from = ?, valid_to = ?, end_reason = 'TRANSFER' "
                + "WHERE student_id = ?", LocalDate.of(2025, 9, 1), LocalDate.of(2026, 6, 30), other);
        search("/api/me/search", "кормо", fixture.strangerJwt()).andExpect(jsonPath("$", hasSize(0)));
        // the administrator still finds them, with the last group
        search("/api/me/search", "кормо", TestJwts.admin())
                .andExpect(jsonPath("$[0].id").value(other.toString()))
                .andExpect(jsonPath("$[0].sublabel").value("4КІ2"));
    }

    @Test
    void aTeacherWithoutJournalsFindsTeachersButNoStudentsOrGradebooks() throws Exception {
        JwtRequestPostProcessor lonely = TestJwts.user(LONELY_ACCOUNT, "samotnii", Roles.TEACHER);
        search("/api/me/search", "ко", lonely).andExpect(jsonPath("$", hasSize(0)));
        search("/api/me/search", "сучасні", lonely).andExpect(jsonPath("$", hasSize(0)));
        search("/api/me/search", "кр", lonely)
                .andExpect(jsonPath("$", hasSize(1)))
                .andExpect(jsonPath("$[0].type").value("TEACHER"))
                .andExpect(jsonPath("$[0].id").value(fixture.curator.getId().toString()))
                .andExpect(jsonPath("$[0].label").value("Кренцін М.Д."))
                .andExpect(jsonPath("$[0].url").value("/t/" + fixture.curator.getId()));

        // an account no teacher is linked to: the same, without reading the journal
        JwtRequestPostProcessor unlinked = TestJwts.user(UUID.fromString("a0000000-0000-4000-8000-0000000003a9"),
                "nikhto", Roles.TEACHER);
        search("/api/me/search", "ко", unlinked).andExpect(jsonPath("$", hasSize(0)));
        search("/api/me/search", "непий", unlinked).andExpect(jsonPath("$[0].type").value("TEACHER"));
    }

    @Test
    void theAdministratorFindsEveryStudentAndGradebook() throws Exception {
        String body = search("/api/me/search", "ко", TestJwts.admin()).andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString();
        assertThat(JsonPath.<List<String>>read(body, "$[?(@.type == 'STUDENT')].id"))
                .containsExactly(mine2.toString(), other.toString(), mine1.toString());
        assertThat(JsonPath.<List<String>>read(body, "$[?(@.type == 'STUDENT')].url")).contains(
                "/admin/students?group=" + fixture.otherGroup.getId() + "&student=" + other);
        assertThat(JsonPath.<List<String>>read(body, "$[?(@.type == 'GRADEBOOK')].url"))
                .containsExactly("/admin/journals/" + fixture.ndksBook);
        // types come in a fixed order: gradebooks, students, teachers
        assertThat(JsonPath.<List<String>>read(body, "$[*].type")).startsWith("GRADEBOOK", "STUDENT");

        search("/api/me/search", "сучасні", TestJwts.admin())
                .andExpect(jsonPath("$[*].id").value(org.hamcrest.Matchers.containsInAnyOrder(
                        fixture.stpBook.toString(), otherBook.toString())));
    }

    @Test
    void layoutTwoWordsApostrophesAndWildcardsAreHandled() throws Exception {
        // «rjyc» typed in the English layout is «конс»
        search("/api/me/search", "rjyc", TestJwts.admin())
                .andExpect(jsonPath("$[0].id").value(mine2.toString()));
        // surname and first name together
        search("/api/me/search", "Коштестенко ол", TestJwts.admin())
                .andExpect(jsonPath("$", hasSize(1)))
                .andExpect(jsonPath("$[0].id").value(mine1.toString()));
        search("/api/me/search", "Коштестенко ма", TestJwts.admin()).andExpect(jsonPath("$", hasSize(0)));
        // the apostrophe is ignored on both sides
        search("/api/me/search", "обєкт", TestJwts.admin()).andExpect(jsonPath("$[0].id").value(notKo.toString()));
        search("/api/me/search", "об'єкт", TestJwts.admin()).andExpect(jsonPath("$[0].id").value(notKo.toString()));
        // a typed wildcard matches only itself
        search("/api/me/search", "%%", TestJwts.admin()).andExpect(jsonPath("$", hasSize(0)));
        search("/api/me/search", "__", TestJwts.admin()).andExpect(jsonPath("$", hasSize(0)));
    }

    @Test
    void aStudentFindsOwnDisciplinesAndNeverOtherStudents() throws Exception {
        jdbc.update("UPDATE student SET account_id = ? WHERE id = ?", STUDENT_ACCOUNT, mine1);
        JwtRequestPostProcessor me = TestJwts.user(STUDENT_ACCOUNT, "student-test", Roles.STUDENT);
        search("/api/student/search", "сучасні", me)
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andExpect(jsonPath("$", hasSize(1)))
                .andExpect(jsonPath("$[0].type").value("DISCIPLINE"))
                .andExpect(jsonPath("$[0].id").value(fixture.stpBook.toString()))
                .andExpect(jsonPath("$[0].url").value("/s/grades/" + fixture.stpBook));
        // «ко» names three students; the student sees only the discipline with a word on «ко»
        String body = search("/api/student/search", "ко", me).andReturn().getResponse().getContentAsString();
        assertThat(JsonPath.<List<String>>read(body, "$[*].type")).containsOnly("DISCIPLINE");
        assertThat(JsonPath.<List<String>>read(body, "$[*].id")).containsExactly(fixture.ndksBook.toString());
        // another group's gradebook of the same discipline is not theirs
        assertThat(body).doesNotContain(otherBook.toString());
    }

    @Test
    void aStudentAccountWithoutAStudentIsRefused() throws Exception {
        search("/api/student/search", "сучасні", TestJwts.user(STUDENT_ACCOUNT, "student-test", Roles.STUDENT))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("ACCOUNT_NOT_LINKED_TO_STUDENT"));
    }

    @Test
    void shortQueriesReadNothingAndBadParametersAre400() throws Exception {
        assertThat(statements(() -> (search("/api/me/search", "к", TestJwts.admin())
                .andExpect(jsonPath("$", hasSize(0)))))).isZero();
        search("/api/me/search", "", TestJwts.admin()).andExpect(jsonPath("$", hasSize(0)));
        search("/api/me/search", "к".repeat(101), TestJwts.admin())
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("q"));
        mvc.perform(get("/api/me/search").param("q", "ко").param("limit", "0").with(TestJwts.admin()))
                .andExpect(status().isBadRequest());
        mvc.perform(get("/api/me/search").param("q", "ко").param("limit", "21").with(TestJwts.admin()))
                .andExpect(status().isBadRequest());
        mvc.perform(get("/api/me/search").param("q", "ко").param("limit", "1").with(TestJwts.admin()))
                .andExpect(jsonPath("$[?(@.type == 'STUDENT')]", hasSize(1)));
    }

    @Test
    void everyReadStaysWithinItsStatementBudget() throws Exception {
        for (int i = 0; i < 40; i++) {
            student("Комплектенко" + i, "Петро", i % 2 == 0 ? fixture.group : fixture.otherGroup);
        }
        jdbc.update("UPDATE student SET account_id = ? WHERE id = ?", STUDENT_ACCOUNT, mine1);
        assertThat(statements(() -> (search("/api/me/search", "ко", fixture.curatorJwt())
                .andExpect(jsonPath("$[?(@.type == 'STUDENT')]", hasSize(8)))))).isEqualTo(TEACHER_BUDGET);
        assertThat(statements(() -> (search("/api/me/search", "ко", TestJwts.admin())
                .andExpect(status().isOk())))).isEqualTo(ADMIN_BUDGET);
        assertThat(statements(() -> (search("/api/student/search", "ко",
                TestJwts.user(STUDENT_ACCOUNT, "student-test", Roles.STUDENT)).andExpect(status().isOk()))))
                .isEqualTo(STUDENT_BUDGET);
    }

    @Test
    void theNamePrefixIndexServesTheSearchExpression() {
        List<String> plan = transaction.execute(status -> {
            jdbc.execute("SET LOCAL enable_seqscan = off");
            return jdbc.queryForList("EXPLAIN SELECT id FROM student WHERE "
                    + "lower(translate(last_name, '''ʼ’‘`', '')) LIKE 'ко%'", String.class);
        });
        assertThat(String.join("\n", plan)).contains("idx_student_last_name_prefix");
        List<String> firstNames = transaction.execute(status -> {
            jdbc.execute("SET LOCAL enable_seqscan = off");
            return jdbc.queryForList("EXPLAIN SELECT id FROM student WHERE "
                    + "lower(translate(first_name, '''ʼ’‘`', '')) LIKE 'ол%'", String.class);
        });
        assertThat(String.join("\n", firstNames)).contains("idx_student_first_name_prefix");
    }

    private ResultActions search(String path, String query, JwtRequestPostProcessor jwt) throws Exception {
        return mvc.perform(get(path).param("q", query).with(jwt));
    }

    /** Statements of one request (MockMvc runs it on this thread). */
    private static long statements(Callable<ResultActions> request) {
        return StatementCounter.count(() -> {
            try {
                return request.call();
            } catch (Exception failed) {
                throw new IllegalStateException(failed);
            }
        });
    }

    private UUID student(String lastName, String firstName, StudentGroup group) {
        return transaction.execute(status -> {
            Student student = new Student(lastName, firstName, null);
            entityManager.persist(student);
            entityManager.persist(new StudentMembership(student.getId(), group.getId(),
                    fixture.semester.getStartsOn(), MembershipReason.ENROLL, null));
            return student.getId();
        });
    }

    /** A pair of the gradebook taught by the teacher: they own it ({@code JournalAccess.OWNERS_OF_G}). */
    private void ownedBy(UUID gradebookId, Teacher teacher) {
        transaction.executeWithoutResult(status -> entityManager.persist(JournalColumn.lesson(gradebookId,
                LocalDate.of(2026, 11, 2), 1, 0,
                new LessonLink(null, LessonOrigin.TEMPLATE, LessonKind.LECTURE, teacher.getId(), false, null))));
    }
}
