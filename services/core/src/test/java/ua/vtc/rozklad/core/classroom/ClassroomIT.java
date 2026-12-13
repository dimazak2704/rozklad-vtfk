package ua.vtc.rozklad.core.classroom;

import static org.assertj.core.api.Assertions.assertThat;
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
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.JwtRequestPostProcessor;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.context.WebApplicationContext;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import ua.vtc.rozklad.core.calendar.Semester;
import ua.vtc.rozklad.core.catalog.ApiTestSupport;
import ua.vtc.rozklad.core.catalog.Discipline;
import ua.vtc.rozklad.core.catalog.StudentGroup;
import ua.vtc.rozklad.core.catalog.Teacher;
import ua.vtc.rozklad.core.classroom.internal.gateway.ClassroomGatewayException.Reason;
import ua.vtc.rozklad.core.classroom.internal.gateway.ClassroomGateways;
import ua.vtc.rozklad.core.journal.Gradebook;
import ua.vtc.rozklad.core.substitution.fixture.ScheduleFixture;
import ua.vtc.rozklad.core.support.CoreIntegrationTest;
import ua.vtc.rozklad.core.support.StatementCounter;
import ua.vtc.rozklad.core.support.TestJwts;

/**
 * {@code /api/me/classroom} and {@code /api/admin/classroom} on the fake provider («демо-Classroom»): one class per
 * gradebook from the name template, a second batch creates nothing, partial failures per row, Google's quota stops
 * the batch with the rows done, unlinking keeps the course (a new batch links it again), who reads and who writes,
 * the curator's export, the settings with optimistic locking, and the SQL budget of the list.
 * <p>
 * 4КІ1 (curator Кренцін) has СТП and НДКС owned by Непийвода and ВП owned by Погосян; Кренцін owns ОПІ in 4КІ2; a
 * fourth teacher has no relation to anything.
 */
@CoreIntegrationTest
class ClassroomIT {

    private static final String PATH = "/api/me/classroom";
    private static final UUID POHOSIAN_ACCOUNT = UUID.fromString("a0000000-0000-4000-8000-0000000000d1");
    private static final UUID STRANGER_ACCOUNT = UUID.fromString("a0000000-0000-4000-8000-0000000000d2");
    /** Semester, teacher card, visible gradebooks, settings, links, names (groups, disciplines, teachers). */
    private static final long LIST_BUDGET = 6;
    /** The group view adds the group, its gradebooks and, for a viewer, one readers check. */
    private static final long GROUP_BUDGET = 9;
    private static final JsonMapper JSON = JsonMapper.builder().build();

    @Autowired
    private WebApplicationContext context;
    @Autowired
    private TransactionTemplate transaction;
    @Autowired
    private EntityManager entityManager;
    @Autowired
    private JdbcTemplate jdbc;
    @Autowired
    private ClassroomGateways gateways;

    private MockMvc mvc;
    private ScheduleFixture schedule;
    private Semester semester;
    private StudentGroup group;
    private StudentGroup otherGroup;
    private UUID stp;
    private UUID ndks;
    private UUID vp;
    private UUID opi;

    @BeforeEach
    void setUp() {
        mvc = ApiTestSupport.mockMvc(context);
        gateways.fake().reset();
        schedule = new ScheduleFixture(transaction, entityManager, jdbc);
        semester = schedule.semester();
        group = schedule.group("4КІ1", 4);
        otherGroup = schedule.group("4КІ2", 4);
        Teacher curator = schedule.teacher("Кренцін М.Д.", "Кренцін Михайло", TestJwts.KRENTSIN_ID, null);
        Teacher owner = schedule.teacher("Непийвода М.В.", "Непийвода Марина", TestJwts.NEPYIVODA_ID, null);
        Teacher pohosian = schedule.teacher("Погосян А.Г.", "Погосян Артем", POHOSIAN_ACCOUNT, null);
        schedule.teacher("Стороння О.О.", "Стороння Олена", STRANGER_ACCOUNT, null);
        jdbc.update("UPDATE teacher SET email = ? WHERE id = ?", "curator@college.test", curator.getId());
        jdbc.update("UPDATE teacher SET email = ? WHERE id = ?", "owner@college.test", owner.getId());
        jdbc.update("UPDATE student_group SET curator_teacher_id = ? WHERE id = ?", curator.getId(), group.getId());
        Discipline stpDiscipline = schedule.discipline("СТП", "Сучасні технології проєктування");
        Discipline ndksDiscipline = schedule.discipline("НДКС", "Налагодження комп'ютерних систем");
        Discipline vpDiscipline = schedule.discipline("ВП", "Веб-програмування");
        Discipline opiDiscipline = schedule.discipline("ОПІ", "Основи програмної інженерії");
        stp = gradebook(group, stpDiscipline);
        ndks = gradebook(group, ndksDiscipline);
        vp = gradebook(group, vpDiscipline);
        opi = gradebook(otherGroup, opiDiscipline);
        schedule.load(semester, group, stpDiscipline, 60, owner);
        schedule.load(semester, group, ndksDiscipline, 60, owner);
        schedule.load(semester, group, vpDiscipline, 60, pohosian);
        schedule.load(semester, otherGroup, opiDiscipline, 60, curator);
    }

    @AfterEach
    void cleanUp() {
        gateways.fake().reset();
        jdbc.update("UPDATE journal_setting SET teachers_see_group_journals = false");
        jdbc.update("""
                UPDATE classroom_setting SET name_template = '{discipline} · {group} · {years}',
                       section_template = '{group}', add_curator = true, provider = NULL, updated_by = NULL,
                       version = 0""");
        jdbc.execute("TRUNCATE classroom_link, gradebook CASCADE");
        schedule.cleanUp();
    }

    @Test
    void theOwnerCreatesOneDemoClassPerGradebookFromTheTemplateAndASecondBatchCreatesNothing() throws Exception {
        JsonNode first = json(create(owner(), stp, ndks).andExpect(status().isOk())
                .andExpect(jsonPath("$.created").value(2))
                .andExpect(jsonPath("$.failed").value(0)));
        JsonNode stpLink = result(first, stp).path("link");
        assertThat(result(first, stp).path("status").asString()).isEqualTo("CREATED");
        assertThat(stpLink.path("name").asString()).isEqualTo("Сучасні технології проєктування · 4КІ1 · 2026/27");
        assertThat(stpLink.path("enrollmentCode").asString()).matches("[a-z2-9]{7}");
        assertThat(stpLink.path("courseId").asString()).matches("[0-9]{12}");
        assertThat(stpLink.path("state").asString()).isEqualTo("ACTIVE");
        assertThat(stpLink.path("demo").asBoolean()).isTrue();
        assertThat(stpLink.path("createdBySystem").asBoolean()).isTrue();
        assertThat(stpLink.path("curatorState").asString()).isEqualTo("ADDED");
        assertThat(stpLink.path("teacher").path("shortName").asString()).isEqualTo("Непийвода М.В.");
        assertThat(jdbc.queryForObject("SELECT alias FROM classroom_link WHERE gradebook_id = ?", String.class, stp))
                .isEqualTo("p:rozklad-" + stp);

        create(owner(), stp, ndks).andExpect(status().isOk())
                .andExpect(jsonPath("$.created").value(0))
                .andExpect(jsonPath("$.alreadyLinked").value(2))
                .andExpect(jsonPath("$.results[0].status").value("ALREADY_LINKED"))
                .andExpect(jsonPath("$.results[0].link.courseId").value(stpLink.path("courseId").asString()));
        assertThat(links()).isEqualTo(2);
    }

    @Test
    void aRefusedRowFailsAloneAndTheNextBatchCreatesIt() throws Exception {
        gateways.fake().failNext("p:rozklad-" + ndks, Reason.PERMISSION_DENIED);
        JsonNode response = json(create(owner(), stp, ndks).andExpect(status().isOk())
                .andExpect(jsonPath("$.created").value(1))
                .andExpect(jsonPath("$.failed").value(1)));
        assertThat(result(response, ndks).path("status").asString()).isEqualTo("FAILED");
        assertThat(result(response, ndks).path("code").asString()).isEqualTo("CLASSROOM_PERMISSION_DENIED");
        assertThat(result(response, ndks).path("message").asString()).contains("Google Workspace for Education");
        assertThat(result(response, ndks).path("link").isNull()).isTrue();

        create(owner(), stp, ndks).andExpect(status().isOk())
                .andExpect(jsonPath("$.created").value(1))
                .andExpect(jsonPath("$.alreadyLinked").value(1));
    }

    @Test
    void googlesQuotaStopsTheBatchWith429AndKeepsTheRowsDone() throws Exception {
        gateways.fake().failNext("p:rozklad-" + ndks, Reason.RATE_LIMITED);
        create(owner(), stp, ndks)
                .andExpect(status().isTooManyRequests())
                .andExpect(header().string(HttpHeaders.RETRY_AFTER, "30"))
                .andExpect(jsonPath("$.code").value("CLASSROOM_RATE_LIMITED"))
                .andExpect(jsonPath("$.results.length()").value(1))
                .andExpect(jsonPath("$.results[0].gradebookId").value(stp.toString()))
                .andExpect(jsonPath("$.results[0].status").value("CREATED"));
        assertThat(links()).isEqualTo(1);

        gateways.fake().failNext("p:rozklad-" + ndks, Reason.UNAVAILABLE);
        create(owner(), ndks)
                .andExpect(status().isServiceUnavailable())
                .andExpect(jsonPath("$.code").value("CLASSROOM_UNAVAILABLE"));
    }

    @Test
    void unlinkingKeepsTheCourseAndTheNextBatchLinksItAgain() throws Exception {
        JsonNode link = result(json(create(owner(), stp)), stp).path("link");
        String courseId = link.path("courseId").asString();

        mvc.perform(delete(PATH + "/" + stp).with(owner())).andExpect(status().isPreconditionRequired())
                .andExpect(jsonPath("$.code").value("IF_MATCH_REQUIRED"));
        mvc.perform(delete(PATH + "/" + stp).with(owner()).header(HttpHeaders.IF_MATCH, "\"7\""))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("CLASSROOM_LINK_CHANGED"));
        mvc.perform(delete(PATH + "/" + stp).with(curator()).header(HttpHeaders.IF_MATCH, "\"0\""))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("CLASSROOM_READ_ONLY"));
        mvc.perform(delete(PATH + "/" + stp).with(owner())
                        .header(HttpHeaders.IF_MATCH, "\"" + link.path("version").asLong() + "\""))
                .andExpect(status().isNoContent());
        assertThat(links()).isZero();
        mvc.perform(delete(PATH + "/" + stp).with(owner()).header(HttpHeaders.IF_MATCH, "\"0\""))
                .andExpect(status().isNotFound());

        // курс у «Google» лишився: псевдонім знаходить той самий клас
        create(owner(), stp).andExpect(status().isOk())
                .andExpect(jsonPath("$.created").value(0))
                .andExpect(jsonPath("$.linked").value(1))
                .andExpect(jsonPath("$.results[0].status").value("LINKED_EXISTING"))
                .andExpect(jsonPath("$.results[0].link.courseId").value(courseId));
    }

    @Test
    void theCuratorAndTheGroupsViewersReadAnotherTeacherIsRefused() throws Exception {
        create(owner(), stp, ndks).andExpect(status().isOk());

        JsonNode curatorView = json(mvc.perform(get(PATH).param("groupId", group.getId().toString()).with(curator()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.group.code").value("4КІ1"))
                .andExpect(jsonPath("$.rows.length()").value(3))
                .andExpect(jsonPath("$.provider").value("FAKE"))
                .andExpect(jsonPath("$.demo").value(true))
                .andExpect(jsonPath("$.canSend").value(false)));
        for (JsonNode row : curatorView.path("rows")) {
            assertThat(row.path("role").asString()).isEqualTo("CURATOR");
            assertThat(row.path("canManage").asBoolean()).isFalse();
        }
        assertThat(row(curatorView, stp).path("link").path("enrollmentCode").asString()).hasSize(7);
        assertThat(row(curatorView, vp).path("link").isNull()).isTrue();
        assertThat(row(curatorView, vp).path("plannedName").asString()).isEqualTo("Веб-програмування · 4КІ1 · 2026/27");
        create(curator(), stp).andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("CLASSROOM_READ_ONLY"));

        // учитель групи без права перегляду журналів групи бачить лише свій журнал
        JsonNode own = json(mvc.perform(get(PATH).param("groupId", group.getId().toString()).with(pohosian()))
                .andExpect(status().isOk()));
        assertThat(own.path("rows")).hasSize(1);
        assertThat(row(own, vp).path("role").asString()).isEqualTo("OWNER");

        jdbc.update("UPDATE journal_setting SET teachers_see_group_journals = true");
        JsonNode viewer = json(mvc.perform(get(PATH).param("groupId", group.getId().toString()).with(pohosian()))
                .andExpect(status().isOk()));
        assertThat(viewer.path("rows")).hasSize(3);
        assertThat(row(viewer, stp).path("role").asString()).isEqualTo("VIEWER");
        assertThat(row(viewer, stp).path("link").path("courseId").asString()).isNotBlank();
        assertThat(row(viewer, vp).path("canManage").asBoolean()).isTrue();
        create(pohosian(), stp).andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("CLASSROOM_NOT_TEACHING"));

        mvc.perform(get(PATH).param("groupId", group.getId().toString()).with(stranger()))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("CLASSROOM_NOT_TEACHING"));
        create(stranger(), stp).andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("CLASSROOM_NOT_TEACHING"));
        mvc.perform(get(PATH).param("groupId", UUID.randomUUID().toString()).with(curator()))
                .andExpect(status().isNotFound());
    }

    @Test
    void eachTeacherListsOwnGradebooksAndCuratedGroupsWithinTheSqlBudget() throws Exception {
        create(owner(), stp).andExpect(status().isOk());
        JsonNode mine = json(withinBudget(get(PATH), owner(), LIST_BUDGET));
        assertThat(mine.path("semester").path("years").asString()).isEqualTo("2026/27");
        assertThat(mine.path("rows")).hasSize(2);
        assertThat(row(mine, stp).path("role").asString()).isEqualTo("OWNER");
        assertThat(row(mine, stp).path("canManage").asBoolean()).isTrue();
        assertThat(row(mine, ndks).path("link").isNull()).isTrue();

        JsonNode curated = json(withinBudget(get(PATH), curator(), LIST_BUDGET));
        assertThat(curated.path("rows")).hasSize(4);
        assertThat(row(curated, opi).path("role").asString()).isEqualTo("OWNER");
        assertThat(row(curated, stp).path("role").asString()).isEqualTo("CURATOR");
        // групи в природному порядку: 4КІ1 перед 4КІ2
        assertThat(curated.path("rows").get(3).path("group").path("code").asString()).isEqualTo("4КІ2");

        withinBudget(get(PATH).param("groupId", group.getId().toString()), TestJwts.admin(), GROUP_BUDGET);
        jdbc.update("UPDATE journal_setting SET teachers_see_group_journals = true");
        withinBudget(get(PATH).param("groupId", group.getId().toString()), pohosian(), GROUP_BUDGET);
    }

    @Test
    void theAdminReadsEverythingButDoesNotCreate() throws Exception {
        create(owner(), stp, ndks).andExpect(status().isOk());
        JsonNode view = json(mvc.perform(get(PATH).param("groupId", group.getId().toString()).with(TestJwts.admin()))
                .andExpect(status().isOk()));
        assertThat(view.path("rows")).hasSize(3);
        assertThat(row(view, stp).path("role").asString()).isEqualTo("ADMIN");
        create(TestJwts.admin(), stp).andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("CLASSROOM_READ_ONLY"));

        mvc.perform(get("/api/admin/classroom").with(TestJwts.admin()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items.length()").value(2))
                .andExpect(jsonPath("$.items[0].group.code").value("4КІ1"))
                .andExpect(jsonPath("$.items[0].discipline.shortName").value("НДКС"))
                .andExpect(jsonPath("$.groups[0].linked").value(2));
        mvc.perform(get("/api/admin/classroom").param("groupId", otherGroup.getId().toString())
                        .with(TestJwts.admin()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items.length()").value(0));
    }

    @Test
    void theCuratorAndTheAdminExportTheGroupsClassesOthersAreRefused() throws Exception {
        create(owner(), stp).andExpect(status().isOk());
        MvcResult xlsx = mvc.perform(get(PATH + "/export.xlsx").param("groupId", group.getId().toString())
                        .with(curator()))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CONTENT_TYPE,
                        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"))
                .andReturn();
        assertThat(xlsx.getResponse().getHeader(HttpHeaders.CONTENT_DISPOSITION)).contains("attachment")
                .contains(".xlsx");
        byte[] bytes = xlsx.getResponse().getContentAsByteArray();
        assertThat(bytes).startsWith(0x50, 0x4b);
        mvc.perform(get(PATH + "/export.xlsx").param("groupId", group.getId().toString()).with(TestJwts.admin()))
                .andExpect(status().isOk());

        jdbc.update("UPDATE journal_setting SET teachers_see_group_journals = true");
        mvc.perform(get(PATH + "/export.xlsx").param("groupId", group.getId().toString()).with(pohosian()))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("CLASSROOM_CURATOR_ONLY"));
        mvc.perform(get(PATH + "/export.xlsx").param("groupId", UUID.randomUUID().toString()).with(curator()))
                .andExpect(status().isNotFound());
        // у тестах notification не запущено: перетворення на PDF недоступне
        mvc.perform(get(PATH + "/export.pdf").param("groupId", group.getId().toString()).with(curator()))
                .andExpect(status().isServiceUnavailable())
                .andExpect(jsonPath("$.code").value("CONVERTER_UNAVAILABLE"));
    }

    @Test
    void theOwnerLinksOneOfOwnCoursesOnce() throws Exception {
        JsonNode courses = json(mvc.perform(get(PATH + "/courses").with(owner()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.demo").value(true))
                .andExpect(jsonPath("$.courses.length()").value(2)));
        String courseId = courses.path("courses").get(0).path("courseId").asString();

        link(owner(), ndks, courseId).andExpect(status().isCreated())
                .andExpect(jsonPath("$.gradebookId").value(ndks.toString()))
                .andExpect(jsonPath("$.link.courseId").value(courseId))
                .andExpect(jsonPath("$.link.createdBySystem").value(false))
                .andExpect(jsonPath("$.link.curatorState").value("ADDED"));
        link(owner(), ndks, courseId).andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("CLASSROOM_ALREADY_LINKED"));
        mvc.perform(get(PATH + "/courses").with(owner()))
                .andExpect(jsonPath("$.courses[?(@.courseId == '%s')].linkedGradebookId".formatted(courseId))
                        .value(ndks.toString()));
        link(owner(), stp, "999999999999").andExpect(status().isNotFound())
                .andExpect(jsonPath("$.code").value("CLASSROOM_COURSE_NOT_FOUND"));
        link(owner(), stp, "p:anything").andExpect(status().isBadRequest());
        link(curator(), stp, courseId).andExpect(status().isForbidden());
        mvc.perform(get(PATH + "/courses").with(TestJwts.admin())).andExpect(status().isForbidden());
    }

    @Test
    void aCourseTheTeacherDoesNotTeachIsNotLinked() throws Exception {
        // the owner's class exists and courses.get finds it, but Pohosian does not teach it
        String othersCourse = result(json(create(owner(), stp)), stp).path("link").path("courseId").asString();
        assertThat(othersCourse).isNotBlank();

        link(pohosian(), vp, othersCourse).andExpect(status().isNotFound())
                .andExpect(jsonPath("$.code").value("CLASSROOM_COURSE_NOT_FOUND"));
        assertThat(jdbc.queryForObject("SELECT count(*) FROM classroom_link WHERE gradebook_id = ?", Integer.class,
                vp)).isZero();
    }

    @Test
    void sendingCodesHasNoCapabilityYet() throws Exception {
        mvc.perform(post(PATH + "/send").with(curator()).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"groupId\": \"%s\"}".formatted(group.getId())))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.capability").value(false))
                .andExpect(jsonPath("$.chats").value(0));
        mvc.perform(post(PATH + "/send").with(stranger()).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"groupId\": \"%s\"}".formatted(group.getId())))
                .andExpect(status().isForbidden());
    }

    @Test
    void theSettingsChangeTheNamesWithOptimisticLockingAndValidation() throws Exception {
        mvc.perform(get("/api/admin/classroom/settings").with(TestJwts.admin()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.version").value(0))
                .andExpect(jsonPath("$.nameTemplate").value("{discipline} · {group} · {years}"))
                .andExpect(jsonPath("$.provider").value("FAKE"))
                .andExpect(jsonPath("$.configuredProvider").value("FAKE"))
                .andExpect(jsonPath("$.providers[?(@.provider == 'DOMAIN')].ready").value(false))
                .andExpect(jsonPath("$.example.name").value("Сучасні технології проєктування · 4КІ1 · 2026/27"));

        settings(0, "{disciplineShort} {group} ({years})", "Група {group}", false, null)
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.version").value(1))
                .andExpect(jsonPath("$.example.name").value("СТП 4КІ1 (2026/27)"))
                .andExpect(jsonPath("$.updatedBy").value("admin"));
        settings(0, "{group}", "", true, null).andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("CLASSROOM_SETTINGS_CHANGED"));
        settings(1, "{teacher} {group}", "", true, null).andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("nameTemplate"));
        settings(1, "https://x.test {group}", "", true, null).andExpect(status().isBadRequest());
        settings(1, "{group}", "", true, "DOMAIN").andExpect(status().isUnprocessableContent())
                .andExpect(jsonPath("$.code").value("CLASSROOM_PROVIDER_NOT_READY"));
        mvc.perform(get("/api/admin/classroom/settings").with(owner())).andExpect(status().isForbidden());

        JsonNode created = json(create(owner(), stp).andExpect(status().isOk()));
        assertThat(result(created, stp).path("link").path("name").asString()).isEqualTo("СТП 4КІ1 (2026/27)");
        assertThat(result(created, stp).path("link").path("curatorState").asString()).isEqualTo("SKIPPED");
    }

    @Test
    void invalidCreateRequestsAre400() throws Exception {
        mvc.perform(post(PATH + "/create").with(owner()).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"gradebookIds\": []}"))
                .andExpect(status().isBadRequest());
        mvc.perform(post(PATH + "/create").with(owner()).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"gradebookIds\": [\"x\"]}"))
                .andExpect(status().isBadRequest());
    }

    // ---- helpers

    private UUID gradebook(StudentGroup of, Discipline discipline) {
        return transaction.execute(status -> {
            Gradebook gradebook = new Gradebook(semester.getId(), of.getId(), discipline.getId());
            entityManager.persist(gradebook);
            return gradebook.getId();
        });
    }

    private ResultActions create(JwtRequestPostProcessor who, UUID... gradebooks) throws Exception {
        String ids = String.join(", ", List.of(gradebooks).stream().map(id -> "\"" + id + "\"").toList());
        return mvc.perform(post(PATH + "/create").with(who).contentType(MediaType.APPLICATION_JSON)
                .content("{\"gradebookIds\": [" + ids + "]}"));
    }

    private ResultActions link(JwtRequestPostProcessor who, UUID gradebook, String courseId) throws Exception {
        return mvc.perform(post(PATH + "/link").with(who).contentType(MediaType.APPLICATION_JSON)
                .content("{\"gradebookId\": \"%s\", \"courseId\": \"%s\"}".formatted(gradebook, courseId)));
    }

    private ResultActions settings(long version, String name, String section, boolean addCurator, String provider)
            throws Exception {
        return mvc.perform(put("/api/admin/classroom/settings").with(TestJwts.admin())
                .contentType(MediaType.APPLICATION_JSON).content(JSON.writeValueAsString(java.util.Map.of(
                        "version", version, "nameTemplate", name, "sectionTemplate", section,
                        "addCurator", addCurator, "provider", provider == null ? "" : provider))
                        .replace("\"provider\":\"\"", "\"provider\":null")));
    }

    private MvcResult withinBudget(MockHttpServletRequestBuilder request, JwtRequestPostProcessor who, long budget)
            throws Exception {
        MvcResult[] result = new MvcResult[1];
        long statements = StatementCounter.count(() -> {
            try {
                result[0] = mvc.perform(request.with(who)).andExpect(status().isOk()).andReturn();
            } catch (Exception e) {
                throw new IllegalStateException(e);
            }
        });
        assertThat(statements).as("statements of the classroom list").isLessThanOrEqualTo(budget);
        return result[0];
    }

    private int links() {
        return jdbc.queryForObject("SELECT count(*) FROM classroom_link", Integer.class);
    }

    private static JsonNode json(ResultActions actions) throws Exception {
        return json(actions.andReturn());
    }

    private static JsonNode json(MvcResult result) throws Exception {
        return JSON.readTree(ApiTestSupport.body(result));
    }

    private static JsonNode result(JsonNode response, UUID gradebook) {
        for (JsonNode result : response.path("results")) {
            if (result.path("gradebookId").asString().equals(gradebook.toString())) {
                return result;
            }
        }
        throw new AssertionError("no result for " + gradebook + " in " + response);
    }

    private static JsonNode row(JsonNode list, UUID gradebook) {
        for (JsonNode row : list.path("rows")) {
            if (row.path("gradebookId").asString().equals(gradebook.toString())) {
                return row;
            }
        }
        throw new AssertionError("no row for " + gradebook + " in " + list);
    }

    private static JwtRequestPostProcessor owner() {
        return TestJwts.user(TestJwts.NEPYIVODA_ID, "nepyivoda", "TEACHER");
    }

    private static JwtRequestPostProcessor curator() {
        return TestJwts.teacher();
    }

    private static JwtRequestPostProcessor pohosian() {
        return TestJwts.user(POHOSIAN_ACCOUNT, "pohosian", "TEACHER");
    }

    private static JwtRequestPostProcessor stranger() {
        return TestJwts.user(STRANGER_ACCOUNT, "stranger", "TEACHER");
    }
}
