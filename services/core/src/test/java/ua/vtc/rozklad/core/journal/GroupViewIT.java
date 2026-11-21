package ua.vtc.rozklad.core.journal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.containsInAnyOrder;
import static org.hamcrest.Matchers.everyItem;
import static org.hamcrest.Matchers.hasSize;
import static org.hamcrest.Matchers.is;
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
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.JwtRequestPostProcessor;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.context.WebApplicationContext;
import ua.vtc.rozklad.contracts.LessonKind;
import ua.vtc.rozklad.core.catalog.ApiTestSupport;
import ua.vtc.rozklad.core.catalog.Discipline;
import ua.vtc.rozklad.core.journal.JournalColumn.LessonLink;
import ua.vtc.rozklad.core.support.CoreIntegrationTest;
import ua.vtc.rozklad.core.support.TestClock;
import ua.vtc.rozklad.core.support.TestJwts;
import ua.vtc.rozklad.core.timetable.LessonOrigin;

/**
 * OWNER-FEEDBACK D-F2 over HTTP: a teacher of the group reads its other gradebooks read-only (setting on), the
 * group's list shows the caller's role in each, and an owner of one subgroup never writes the other subgroup's
 * students. The English case: the teacher of subgroup 2 of «Англійська мова» tried to grade a student of subgroup 1.
 */
@CoreIntegrationTest
class GroupViewIT {

    private static final LocalDate THURSDAY = LocalDate.of(2026, 11, 19);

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
    private JournalFixture fixture;
    private UUID english;
    private UUID first;
    private UUID second;
    private JournalColumn firstPair;
    private JournalColumn secondPair;
    private JournalColumn stpPair;

    @BeforeEach
    void groupWithEnglishInSubgroups() {
        clock.stopAt(JournalFixture.NOW);
        mvc = ApiTestSupport.mockMvc(context);
        fixture = new JournalFixture(transaction, entityManager, jdbc).create();
        List<UUID> students = fixture.students(2, fixture.semester.getStartsOn());
        first = students.get(0);
        second = students.get(1);
        fixture.subgroup(first, 1);
        fixture.subgroup(second, 2);
        Discipline discipline = fixture.schedule.discipline("Англ", "Англійська мова");
        // підгрупа 1 — Непийвода, підгрупа 2 — Погосян (у СТП ні той, ні інший не викладає)
        fixture.schedule.splitLoad(fixture.semester, fixture.group, discipline, 64, fixture.substitute,
                fixture.stranger);
        english = fixture.gradebook(discipline);
        firstPair = lesson(english, 1, fixture.substitute);
        secondPair = lesson(english, 2, fixture.stranger);
        stpPair = fixture.lesson(THURSDAY, 1, 0, fixture.owner, null);
    }

    @AfterEach
    void cleanUp() {
        jdbc.update("UPDATE journal_setting SET teachers_see_group_journals = true");
        clock.reset();
        fixture.cleanUp();
    }

    /** The regression of the owner's case: subgroup 2's teacher cannot grade subgroup 1, in any column. */
    @Test
    void theTeacherOfSubgroupTwoNeverGradesAStudentOfSubgroupOne() throws Exception {
        UUID wholeGroup = createColumn(fixture.strangerJwt());

        batch(english, fixture.strangerJwt(), op(firstPair, first), op(wholeGroup, first), op(secondPair, second),
                op(wholeGroup, second))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.results[0].status").value("REJECTED"))
                .andExpect(jsonPath("$.results[0].problem.code").value("OTHER_SUBGROUP"))
                .andExpect(jsonPath("$.results[1].status").value("REJECTED"))
                .andExpect(jsonPath("$.results[1].problem.code").value("OTHER_SUBGROUP"))
                .andExpect(jsonPath("$.results[1].problem.detail")
                        .value("Студент не у вашій підгрупі: ви ведете підгрупу 2."))
                .andExpect(jsonPath("$.results[2].status").value("APPLIED"))
                .andExpect(jsonPath("$.results[3].status").value("APPLIED"));
        batch(english, fixture.substituteJwt(), op(firstPair, first), op(secondPair, second))
                .andExpect(jsonPath("$.results[0].status").value("APPLIED"))
                .andExpect(jsonPath("$.results[1].problem.code").value("OTHER_SUBGROUP"));
        // адміністратор не обмежений підгрупою
        mvc.perform(post("/api/me/journal/gradebooks/{id}/entries/batch", english).with(TestJwts.admin())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"atomic\":true,\"source\":\"GRID\",\"reason\":\"Виправлення\",\"ops\":[%s]}"
                                .formatted(op(wholeGroup, first))))
                .andExpect(status().isOk());

        read(english, fixture.strangerJwt()).andExpect(status().isOk())
                .andExpect(jsonPath("$.gradebook.role").value("OWNER"))
                .andExpect(jsonPath("$.writeSubgroups", contains(2)))
                .andExpect(jsonPath("$.columns[?(@.id=='%s')].readOnlyReason".formatted(firstPair.getId()))
                        .value(contains("OTHER_SUBGROUP")))
                .andExpect(jsonPath("$.columns[?(@.id=='%s')].writable".formatted(secondPair.getId()))
                        .value(contains(true)));
        read(fixture.gradebookId, fixture.ownerJwt()).andExpect(jsonPath("$.writeSubgroups", hasSize(0)));
    }

    /**
     * «Substitute on the own pair» stays (D-F2): the owner of subgroup 1 who stands in for subgroup 2's teacher grades
     * and writes the topic of that pair, a whole-group pair it substitutes too, until the substitute access ends.
     */
    @Test
    void theOwnerOfSubgroupOneGradesTheSubgroupTwoPairItSubstitutes() throws Exception {
        JournalColumn standIn = lesson(english, THURSDAY, 3, 2, fixture.substitute, UUID.randomUUID());
        JournalColumn wholeGroupStandIn = lesson(english, THURSDAY, 4, 0, fixture.substitute, UUID.randomUUID());
        JournalColumn oldStandIn = lesson(english, LocalDate.of(2026, 11, 2), 3, 2, fixture.substitute,
                UUID.randomUUID());

        batch(english, fixture.substituteJwt(), op(standIn, second), op(wholeGroupStandIn, second),
                op(oldStandIn, second), op(secondPair, second))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.results[0].status").value("APPLIED"))
                .andExpect(jsonPath("$.results[1].status").value("APPLIED"))
                .andExpect(jsonPath("$.results[2].problem.code").value("SUBSTITUTE_EXPIRED"))
                .andExpect(jsonPath("$.results[3].problem.code").value("OTHER_SUBGROUP"));
        mvc.perform(put("/api/me/journal/columns/{id}/log", standIn.getId()).with(fixture.substituteJwt())
                        .contentType(MediaType.APPLICATION_JSON).content("{\"topic\":\"Present Perfect\"}"))
                .andExpect(status().isOk());
        read(english, fixture.substituteJwt()).andExpect(jsonPath("$.gradebook.role").value("OWNER"))
                .andExpect(jsonPath("$.writeSubgroups", contains(1)))
                .andExpect(jsonPath("$.columns[?(@.id=='%s')].writable".formatted(standIn.getId()))
                        .value(contains(true)))
                .andExpect(jsonPath("$.columns[?(@.id=='%s')].readOnlyReason".formatted(oldStandIn.getId()))
                        .value(contains("SUBSTITUTE_EXPIRED")));
    }

    /** Deleting a column with its entries is writing them: the owner of subgroup 1 erases no grades of subgroup 2. */
    @Test
    void theOwnerOfSubgroupOneDeletesNoColumnHoldingSubgroupTwoGrades() throws Exception {
        UUID wholeGroup = createColumn(fixture.strangerJwt());
        batch(english, fixture.strangerJwt(), op(wholeGroup, second), op(secondPair, second))
                .andExpect(jsonPath("$.results[*].status", everyItem(is("APPLIED"))));
        jdbc.update("UPDATE journal_column SET state = 'ORPHANED' WHERE id = ?", secondPair.getId());
        String path = "/api/me/journal/gradebooks/{id}/columns/{column}";

        mvc.perform(delete(path, english, wholeGroup).param("withEntries", "true").with(fixture.substituteJwt()))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("OTHER_SUBGROUP"));
        mvc.perform(delete(path, english, secondPair.getId()).param("withEntries", "true")
                        .with(fixture.substituteJwt()))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("OTHER_SUBGROUP"));
        assertThat(jdbc.queryForObject("SELECT count(*) FROM journal_entry WHERE gradebook_id = ?", Long.class,
                english)).isEqualTo(2);

        // викладач підгрупи 2 видаляє стовпці, де лише його студенти
        mvc.perform(delete(path, english, wholeGroup).param("withEntries", "true").with(fixture.strangerJwt()))
                .andExpect(status().isNoContent());
        mvc.perform(delete(path, english, secondPair.getId()).param("withEntries", "true")
                        .with(fixture.strangerJwt()))
                .andExpect(status().isNoContent());
    }

    /** A swap of subgroups in the load changes the write limit, so a cached read is no longer current. */
    @Test
    void swappingTheSubgroupsOfTheLoadChangesTheGradebookEtag() throws Exception {
        // лише навантаження визначає підгрупи власників: пари підгруп прибрано
        jdbc.update("DELETE FROM journal_column WHERE id IN (?, ?)", firstPair.getId(), secondPair.getId());
        String etag = read(english, fixture.strangerJwt()).andExpect(jsonPath("$.writeSubgroups", contains(2)))
                .andReturn().getResponse().getHeader(HttpHeaders.ETAG);
        mvc.perform(get("/api/me/journal/gradebooks/{id}", english).header(HttpHeaders.IF_NONE_MATCH, etag)
                        .with(fixture.strangerJwt()))
                .andExpect(status().isNotModified());

        jdbc.update("""
                UPDATE load_item_teacher SET subgroup_number = 3 - subgroup_number
                WHERE load_item_id IN (SELECT li.id FROM load_item li JOIN gradebook g
                                           ON g.semester_id = li.semester_id AND g.group_id = li.group_id
                                          AND g.discipline_id = li.discipline_id
                                       WHERE g.id = ?)""", english);

        mvc.perform(get("/api/me/journal/gradebooks/{id}", english).header(HttpHeaders.IF_NONE_MATCH, etag)
                        .with(fixture.strangerJwt()))
                .andExpect(status().isOk())
                .andExpect(header().exists(HttpHeaders.ETAG))
                .andExpect(jsonPath("$.writeSubgroups", contains(1)));
    }

    @Test
    void aTeacherOfTheGroupReadsItsOtherGradebooksButWritesNothingThere() throws Exception {
        read(fixture.gradebookId, fixture.strangerJwt()).andExpect(status().isOk())
                .andExpect(jsonPath("$.gradebook.role").value("VIEWER"))
                .andExpect(jsonPath("$.columns[*].writable", everyItem(is(false))))
                .andExpect(jsonPath("$.columns[*].readOnlyReason", everyItem(is("READ_ONLY_ROLE"))))
                .andExpect(jsonPath("$.scale.changeable").value(false));
        batch(fixture.gradebookId, fixture.strangerJwt(), op(stpPair, first)).andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("JOURNAL_NOT_OWNER"))
                .andExpect(jsonPath("$.detail").value("Журнал іншої дисципліни групи відкрито лише для перегляду."));
        mvc.perform(post("/api/me/journal/gradebooks/{id}/columns", fixture.gradebookId).with(fixture.strangerJwt())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"kind\":\"MODULE\",\"title\":\"Модуль\",\"date\":\"2026-11-20\"}"))
                .andExpect(status().isForbidden());
        mvc.perform(put("/api/me/journal/columns/{id}/log", stpPair.getId()).with(fixture.strangerJwt())
                        .contentType(MediaType.APPLICATION_JSON).content("{\"topic\":\"Тема\"}"))
                .andExpect(status().isForbidden());
        // «Мої журнали» не змінюються: там лише власні
        mvc.perform(get("/api/me/journal/gradebooks").param("semesterId", fixture.semester.getId().toString())
                        .with(fixture.strangerJwt()))
                .andExpect(jsonPath("$", hasSize(1)))
                .andExpect(jsonPath("$[0].id").value(english.toString()));

        group(fixture.strangerJwt()).andExpect(status().isOk())
                .andExpect(jsonPath("$", hasSize(2)))
                .andExpect(jsonPath("$[*].role", containsInAnyOrder("OWNER", "VIEWER")))
                .andExpect(jsonPath("$[?(@.id=='%s')].gradeScale".formatted(english)).value(contains("TWELVE")));
        group(fixture.curatorJwt()).andExpect(jsonPath("$[*].role", containsInAnyOrder("CURATOR", "CURATOR")));
        group(TestJwts.admin()).andExpect(jsonPath("$[*].role", containsInAnyOrder("ADMIN", "ADMIN")));
        group(fixture.ownerJwt()).andExpect(jsonPath("$[*].role", containsInAnyOrder("OWNER", "VIEWER")));
    }

    @Test
    void withTheSettingOffATeacherSeesOnlyTheOwnGradebooksOfTheGroup() throws Exception {
        jdbc.update("UPDATE journal_setting SET teachers_see_group_journals = false");

        read(fixture.gradebookId, fixture.strangerJwt()).andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("JOURNAL_NOT_OWNER"));
        group(fixture.strangerJwt()).andExpect(status().isOk())
                .andExpect(jsonPath("$", hasSize(1)))
                .andExpect(jsonPath("$[0].role").value("OWNER"));
        group(fixture.curatorJwt()).andExpect(jsonPath("$", hasSize(2)));
    }

    @Test
    void someoneWhoNeitherTeachesNorCuratesTheGroupGets403() throws Exception {
        // Прокопчук у цьому тесті не має ні навантаження, ні пар у групі, і не куратор
        mvc.perform(get("/api/me/journal/groups/{id}/gradebooks", fixture.group.getId())
                        .with(fixture.scheduledJwt()))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("JOURNAL_NOT_OWNER"))
                .andExpect(jsonPath("$.detail").value("Ви не викладаєте в цій групі в цьому семестрі."));
        read(fixture.gradebookId, fixture.scheduledJwt()).andExpect(status().isForbidden());
        mvc.perform(get("/api/me/journal/groups/{id}/gradebooks", UUID.randomUUID()).with(fixture.ownerJwt()))
                .andExpect(status().isNotFound());
        mvc.perform(get("/api/me/journal/groups/{id}/gradebooks", fixture.group.getId()))
                .andExpect(status().isUnauthorized());
    }

    private static org.hamcrest.Matcher<Iterable<? extends Object>> contains(Object... items) {
        return org.hamcrest.Matchers.contains(items);
    }

    private JournalColumn lesson(UUID gradebookId, int subgroup, ua.vtc.rozklad.core.catalog.Teacher teacher) {
        return lesson(gradebookId, THURSDAY, 2, subgroup, teacher, null);
    }

    /** A pair of the gradebook; {@code changeId} non-null: made by a change, {@code teacher} substitutes. */
    private JournalColumn lesson(UUID gradebookId, LocalDate date, int pair, int subgroup,
                                 ua.vtc.rozklad.core.catalog.Teacher teacher, UUID changeId) {
        return transaction.execute(status -> {
            JournalColumn column = JournalColumn.lesson(gradebookId, date, pair, subgroup,
                    new LessonLink(null, changeId == null ? LessonOrigin.TEMPLATE : LessonOrigin.CHANGE,
                            LessonKind.PRACTICE, teacher.getId(), false, changeId));
            entityManager.persist(column);
            return column;
        });
    }

    private UUID createColumn(JwtRequestPostProcessor jwt) throws Exception {
        return ApiTestSupport.id(mvc.perform(post("/api/me/journal/gradebooks/{id}/columns", english).with(jwt)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"kind\":\"CONTROL\",\"title\":\"Тест\",\"date\":\"2026-11-19\"}"))
                .andExpect(status().isCreated())
                .andReturn());
    }

    private ResultActions read(UUID gradebookId, JwtRequestPostProcessor jwt) throws Exception {
        return mvc.perform(get("/api/me/journal/gradebooks/{id}", gradebookId).with(jwt));
    }

    private ResultActions group(JwtRequestPostProcessor jwt) throws Exception {
        return mvc.perform(get("/api/me/journal/groups/{id}/gradebooks", fixture.group.getId())
                .param("semesterId", fixture.semester.getId().toString()).with(jwt));
    }

    private static String op(JournalColumn column, UUID student) {
        return op(column.getId(), student);
    }

    private static String op(UUID column, UUID student) {
        return "{\"opId\":\"%s\",\"columnId\":\"%s\",\"studentId\":\"%s\",\"grade\":9}".formatted(UUID.randomUUID(),
                column, student);
    }

    private ResultActions batch(UUID gradebookId, JwtRequestPostProcessor jwt, String... ops) throws Exception {
        return mvc.perform(post("/api/me/journal/gradebooks/{id}/entries/batch", gradebookId).with(jwt)
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"atomic\":false,\"source\":\"GRID\",\"ops\":[%s]}".formatted(String.join(",", ops))));
    }
}
