package ua.vtc.rozklad.core.journal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.hasSize;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.jayway.jsonpath.JsonPath;
import jakarta.persistence.EntityManager;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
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
import ua.vtc.rozklad.core.catalog.ApiTestSupport;
import ua.vtc.rozklad.core.support.CoreIntegrationTest;
import ua.vtc.rozklad.core.support.StatementCounter;
import ua.vtc.rozklad.core.support.TestClock;
import ua.vtc.rozklad.core.support.TestJwts;

/**
 * The topic plan (J-02): the plan's whole-list PUT under {@code topic_plan_version}, paste and program copy with dry
 * runs, the importer's program topics, ghost topics and their accept into lesson logs with audit, the lesson log's
 * plan topic, {@link JournalTopicQueries} and the read budgets.
 */
@CoreIntegrationTest
class TopicPlanIT {

    /** Reads of the plan and of the suggestions: resolve, version, topics, pairs, program, settings. */
    private static final long READ_BUDGET = 12;
    private static final LocalDate MONDAY = LocalDate.of(2026, 11, 16);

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
    private JournalTopicQueries topicQueries;

    private MockMvc mvc;
    private JournalFixture fixture;

    @BeforeEach
    void gradebook() {
        clock.stopAt(JournalFixture.NOW);
        mvc = ApiTestSupport.mockMvc(context);
        fixture = new JournalFixture(transaction, entityManager, jdbc).create();
    }

    @AfterEach
    void cleanUp() {
        clock.reset();
        jdbc.execute("DELETE FROM topic_plan_item");
        fixture.cleanUp();
    }

    @Test
    void theOwnerReplacesThePlanUnderItsVersionAndKeepsTheIdsOfKeptTopics() throws Exception {
        plan(fixture.ownerJwt()).andExpect(status().isOk())
                .andExpect(jsonPath("$.version").value(0))
                .andExpect(jsonPath("$.editable").value(true))
                .andExpect(jsonPath("$.items", hasSize(0)))
                .andExpect(jsonPath("$.program").doesNotExist())
                .andExpect(jsonPath("$.hoursPerPair").value(2));

        String saved = body(replace(fixture.ownerJwt(), 0, """
                [{"section":"Розділ 1","title":" Вступ ","kind":"LECTURE","hours":2},
                 {"title":"Моделі даних","kind":"LECTURE","hours":4},
                 {"title":"Лабораторна робота 1","kind":"LAB","hours":2}]""", null)
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.version").value(1))
                .andExpect(jsonPath("$.items[0].title").value("Вступ"))
                .andExpect(jsonPath("$.items[0].source").value("MANUAL"))
                .andExpect(jsonPath("$.items[1].pairs").value(2))
                .andExpect(jsonPath("$.progress.topics").value(3))
                .andExpect(jsonPath("$.progress.plannedHours").value(8)));
        String intro = JsonPath.read(saved, "$.items[0].id");
        String lab = JsonPath.read(saved, "$.items[2].id");

        replace(fixture.ownerJwt(), 0, "[]", null).andExpect(status().isConflict());
        replace(fixture.ownerJwt(), 1, """
                [{"id":"%s","title":"Лабораторна робота 1","kind":"LAB","hours":2},
                 {"id":"%s","title":"Вступ до курсу","kind":"LECTURE","hours":2}]""".formatted(lab, intro), null)
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.version").value(2))
                .andExpect(jsonPath("$.items[0].id").value(lab))
                .andExpect(jsonPath("$.items[1].id").value(intro))
                .andExpect(jsonPath("$.items[1].title").value("Вступ до курсу"))
                .andExpect(jsonPath("$.items", hasSize(2)));

        replace(fixture.ownerJwt(), 2, "[{\"id\":\"%s\",\"title\":\"Т\",\"kind\":\"LAB\",\"hours\":2}]"
                .formatted(UUID.randomUUID()), null).andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("items[0].id"));
        replace(fixture.ownerJwt(), 2, "[{\"id\":\"%s\",\"title\":\"Т\",\"kind\":\"LAB\",\"hours\":2},"
                + "{\"id\":\"%s\",\"title\":\"Т\",\"kind\":\"LAB\",\"hours\":2}]".formatted(lab, lab), null)
                .andExpect(status().isBadRequest());
        replace(fixture.ownerJwt(), 2, "[{\"title\":\" \",\"kind\":\"LAB\",\"hours\":0}]", null)
                .andExpect(status().isBadRequest());
        mvc.perform(put(planPath()).with(fixture.ownerJwt()).contentType(MediaType.APPLICATION_JSON)
                .content("{\"items\":[]}")).andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("version"));

        plan(fixture.curatorJwt()).andExpect(status().isOk()).andExpect(jsonPath("$.editable").value(false))
                .andExpect(jsonPath("$.items", hasSize(2)));
        replace(fixture.curatorJwt(), 2, "[]", null).andExpect(status().isForbidden());
        plan(fixture.strangerJwt()).andExpect(status().isForbidden());
        replace(TestJwts.admin(), 2, "[]", null).andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("reason"));
        replace(TestJwts.admin(), 2, "[]", "Помилковий план").andExpect(status().isOk())
                .andExpect(jsonPath("$.items", hasSize(0)));
        mvc.perform(get("/api/me/journal/gradebooks/{id}/topic-plan", UUID.randomUUID()).with(fixture.ownerJwt()))
                .andExpect(status().isNotFound());

        assertThat(jdbc.queryForList("""
                        SELECT after ->> 'topicPlanChange' FROM journal_entry_audit
                        WHERE gradebook_id = ? AND op = 'CONFIG' AND column_id IS NULL ORDER BY at, id""",
                String.class, fixture.gradebookId)).containsExactly("REPLACE", "REPLACE", "REPLACE");
        assertThat(fixture.revision()).isZero();
    }

    @Test
    void aPasteIsPreviewedFirstThenAppendedOrReplacesThePlan() throws Exception {
        String text = "Тема\\tЛекц.\\tЛаб.\\nВступ\\t2\\t\\nТаблиці\\t2\\t4\\nТема без годин";
        paste(fixture.ownerJwt(), true, 0, text, null).andExpect(status().isOk())
                .andExpect(jsonPath("$.applied").value(false))
                .andExpect(jsonPath("$.mode").value("APPEND"))
                .andExpect(jsonPath("$.rows", hasSize(4)))
                .andExpect(jsonPath("$.rows[2].kind").value("LAB"))
                .andExpect(jsonPath("$.rows[3].hoursGuessed").value(true))
                .andExpect(jsonPath("$.warnings", hasSize(1)))
                .andExpect(jsonPath("$.plan").doesNotExist());
        plan(fixture.ownerJwt()).andExpect(jsonPath("$.version").value(0)).andExpect(jsonPath("$.items", hasSize(0)));

        paste(fixture.ownerJwt(), false, 0, text, null).andExpect(status().isOk())
                .andExpect(jsonPath("$.applied").value(true))
                .andExpect(jsonPath("$.plan.version").value(1))
                .andExpect(jsonPath("$.plan.items", hasSize(4)))
                .andExpect(jsonPath("$.plan.items[3].source").value("PASTE"));
        paste(fixture.ownerJwt(), false, 0, text, null).andExpect(status().isConflict());
        paste(fixture.ownerJwt(), true, 0, text, null).andExpect(status().isConflict());
        paste(fixture.ownerJwt(), false, 1, "Тема 5. Індекси — 2 год", "REPLACE").andExpect(status().isOk())
                .andExpect(jsonPath("$.plan.items", hasSize(1)))
                .andExpect(jsonPath("$.plan.items[0].position").value(0));
        paste(fixture.ownerJwt(), false, 2, "1\\t2\\t3", null).andExpect(status().isUnprocessableContent())
                .andExpect(jsonPath("$.code").value("TOPIC_PASTE_EMPTY"));
        paste(fixture.curatorJwt(), true, 2, "Тема", null).andExpect(status().isForbidden());
        paste(fixture.ownerJwt(), false, 2, "Тема\\t2\\n".repeat(301), null)
                .andExpect(status().isUnprocessableContent())
                .andExpect(jsonPath("$.code").value("TOPIC_PLAN_TOO_LARGE"));
    }

    @Test
    void theImporterStoresProgramTopicsAndTheOwnerCopiesThemIntoThePlan() throws Exception {
        copyProgram(fixture.ownerJwt(), false, 0).andExpect(status().isUnprocessableContent())
                .andExpect(jsonPath("$.code").value("PROGRAM_TOPICS_MISSING"));

        String topics = """
                {"topics":[{"section":"Розділ 1. Основи","title":"Вступ","kind":"LECTURE","hours":2},
                           {"section":" ","title":"Лабораторна робота 1","kind":"LAB","hours":4}]}""";
        importProgram(TestJwts.importerService(), fixture.stp.getId(), true, topics).andExpect(status().isOk())
                .andExpect(jsonPath("$.applied").value(false)).andExpect(jsonPath("$.topics").value(2));
        plan(fixture.ownerJwt()).andExpect(jsonPath("$.program").doesNotExist());
        importProgram(TestJwts.importerService(), fixture.stp.getId(), false, topics).andExpect(status().isOk())
                .andExpect(jsonPath("$.applied").value(true)).andExpect(jsonPath("$.hours").value(6));
        // повторний крок імпорту замінює теми, а не дописує
        importProgram(TestJwts.admin(), fixture.stp.getId(), false, topics).andExpect(status().isOk());
        importProgram(TestJwts.importerService(), UUID.randomUUID(), false, topics).andExpect(status().isNotFound());
        importProgram(TestJwts.importerService(), fixture.stp.getId(), false, "{\"topics\":[]}")
                .andExpect(status().isBadRequest());
        importProgram(fixture.ownerJwt(), fixture.stp.getId(), false, topics).andExpect(status().isForbidden());

        plan(fixture.ownerJwt()).andExpect(jsonPath("$.program.topics").value(2))
                .andExpect(jsonPath("$.program.hours").value(6));
        copyProgram(fixture.ownerJwt(), true, 0).andExpect(status().isOk())
                .andExpect(jsonPath("$.applied").value(false)).andExpect(jsonPath("$.mode").value("REPLACE"))
                .andExpect(jsonPath("$.rows", hasSize(2)));
        copyProgram(fixture.ownerJwt(), false, 0).andExpect(status().isOk())
                .andExpect(jsonPath("$.plan.items", hasSize(2)))
                .andExpect(jsonPath("$.plan.items[0].section").value("Розділ 1. Основи"))
                .andExpect(jsonPath("$.plan.items[1].section").doesNotExist())
                .andExpect(jsonPath("$.plan.items[1].source").value("PROGRAM"))
                .andExpect(jsonPath("$.plan.items[1].pairs").value(2));
        assertThat(jdbc.queryForObject("SELECT count(*) FROM topic_plan_item WHERE discipline_id = ?", Long.class,
                fixture.stp.getId())).isEqualTo(2);
    }

    @Test
    void ghostTopicsAreAcceptedUpToTodayIntoAuditedLessonLogs() throws Exception {
        JournalColumn monday = fixture.lesson(MONDAY, 1, 0, fixture.owner, null);
        JournalColumn wednesday = fixture.lesson(MONDAY.plusDays(2), 1, 0, fixture.owner, null);
        JournalColumn thursday = fixture.lesson(MONDAY.plusDays(3), 1, 0, fixture.owner, null);
        JournalColumn friday = fixture.lesson(JournalFixture.TODAY, 3, 0, fixture.owner, null);
        JournalColumn nextWeek = fixture.lesson(MONDAY.plusDays(7), 1, 0, fixture.owner, null);
        JournalColumn cancelled = fixture.lesson(MONDAY.plusDays(1), 1, 0, fixture.owner, null);
        transaction.executeWithoutResult(status -> entityManager.find(JournalColumn.class, cancelled.getId()).orphan());
        String saved = body(replace(fixture.ownerJwt(), 0, """
                [{"title":"Вступ","kind":"LECTURE","hours":2},
                 {"title":"Моделі даних","kind":"LECTURE","hours":4},
                 {"title":"Нормалізація","kind":"LECTURE","hours":2}]""", null));
        String intro = JsonPath.read(saved, "$.items[0].id");
        String models = JsonPath.read(saved, "$.items[1].id");
        // свою тему вчитель уже записав: пара не отримує підказки й не покриває тем плану
        log(thursday.getId(), "{\"topic\":\"Екскурсія\",\"version\":null}").andExpect(status().isOk());

        suggestions(fixture.ownerJwt()).andExpect(status().isOk())
                .andExpect(jsonPath("$.planVersion").value(1))
                .andExpect(jsonPath("$.today").value("2026-11-20"))
                .andExpect(jsonPath("$.suggestions", hasSize(4)))
                .andExpect(jsonPath("$.suggestions[0].columnId").value(monday.getId().toString()))
                .andExpect(jsonPath("$.suggestions[0].topic").value("Вступ"))
                .andExpect(jsonPath("$.suggestions[1].topic").value("Моделі даних (ч. 1/2)"))
                .andExpect(jsonPath("$.suggestions[2].columnId").value(friday.getId().toString()))
                .andExpect(jsonPath("$.suggestions[2].topic").value("Моделі даних (ч. 2/2)"))
                .andExpect(jsonPath("$.suggestions[3].columnId").value(nextWeek.getId().toString()))
                .andExpect(jsonPath("$.progress.lagPairs").value(2));
        suggestions(fixture.curatorJwt()).andExpect(status().isOk()).andExpect(jsonPath("$.editable").value(false));

        accept(fixture.ownerJwt(), "{\"version\":0,\"until\":\"2026-11-20\"}").andExpect(status().isConflict());
        accept(fixture.ownerJwt(), "{\"version\":1}").andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("until"));
        accept(fixture.curatorJwt(), "{\"version\":1,\"until\":\"2026-11-20\"}").andExpect(status().isForbidden());
        accept(fixture.ownerJwt(), "{\"version\":1,\"until\":\"2026-11-20\"}").andExpect(status().isOk())
                .andExpect(jsonPath("$.accepted").value(3))
                .andExpect(jsonPath("$.logs[0].columnId").value(monday.getId().toString()))
                .andExpect(jsonPath("$.logs[0].planItemId").value(intro))
                .andExpect(jsonPath("$.revision").value(2));

        assertThat(jdbc.queryForList("SELECT topic FROM lesson_log WHERE plan_item_id = ? ORDER BY topic",
                String.class, UUID.fromString(models)))
                .containsExactly("Моделі даних (ч. 1/2)", "Моделі даних (ч. 2/2)");
        assertThat(jdbc.queryForList("""
                        SELECT after ->> 'topic' FROM journal_entry_audit
                        WHERE gradebook_id = ? AND op = 'CONFIG' AND (after ->> 'accepted')::boolean""",
                String.class, fixture.gradebookId)).hasSize(3);
        read().andExpect(jsonPath("$.log[?(@.columnId=='%s')].planItemId".formatted(monday.getId()))
                .value(org.hamcrest.Matchers.contains(intro)));
        suggestions(fixture.ownerJwt()).andExpect(jsonPath("$.suggestions", hasSize(1)))
                .andExpect(jsonPath("$.suggestions[0].topic").value("Нормалізація"))
                .andExpect(jsonPath("$.progress.coveredTopics").value(2))
                .andExpect(jsonPath("$.progress.coveredHours").value(6))
                .andExpect(jsonPath("$.progress.lagPairs").value(0));
        plan(fixture.ownerJwt()).andExpect(jsonPath("$.items[1].coveredPairs").value(2));
        accept(fixture.ownerJwt(), "{\"version\":1,\"columnIds\":[\"%s\"]}".formatted(monday.getId()))
                .andExpect(status().isOk()).andExpect(jsonPath("$.accepted").value(0))
                .andExpect(jsonPath("$.revision").value(2));

        Map<UUID, TopicProgress> progress = transaction.execute(status -> topicQueries.topicProgress(
                List.of(fixture.gradebookId, UUID.randomUUID())));
        assertThat(progress.get(fixture.gradebookId)).isEqualTo(new TopicProgress(3, 2, 8, 6, 0));
        assertThat(progress.values()).contains(TopicProgress.NONE);
    }

    @Test
    void aLessonLogNamesATopicOfItsOwnPlanOnly() throws Exception {
        JournalColumn pair = fixture.lesson(MONDAY, 1, 0, fixture.owner, null);
        String saved = body(replace(fixture.ownerJwt(), 0, "[{\"title\":\"Вступ\",\"kind\":\"LECTURE\",\"hours\":2}]",
                null));
        String intro = JsonPath.read(saved, "$.items[0].id");

        log(pair.getId(), "{\"version\":null,\"planItemId\":\"%s\"}".formatted(UUID.randomUUID()))
                .andExpect(status().isUnprocessableContent())
                .andExpect(jsonPath("$.code").value("TOPIC_NOT_IN_PLAN"));
        log(pair.getId(), "{\"version\":null,\"planItemId\":\"%s\"}".formatted(intro)).andExpect(status().isOk())
                .andExpect(jsonPath("$.topic").value("Вступ")).andExpect(jsonPath("$.planItemId").value(intro));
        // правка тексту без planItemId лишає тему плану; unlinkPlanItem її знімає; порожня тема знімає все
        log(pair.getId(), "{\"version\":0,\"topic\":\"Вступ (повторення)\"}").andExpect(status().isOk())
                .andExpect(jsonPath("$.planItemId").value(intro));
        log(pair.getId(), "{\"version\":1,\"topic\":\"Вступ (повторення)\",\"unlinkPlanItem\":true}")
                .andExpect(status().isOk()).andExpect(jsonPath("$.planItemId").doesNotExist());
        log(pair.getId(), "{\"version\":2,\"planItemId\":\"%s\"}".formatted(intro)).andExpect(status().isOk());
        log(pair.getId(), "{\"version\":3,\"topic\":\"\"}").andExpect(status().isOk())
                .andExpect(jsonPath("$.topic").doesNotExist()).andExpect(jsonPath("$.planItemId").doesNotExist());

        // видалена з плану тема не стирає тему пари, лише посилання
        log(pair.getId(), "{\"version\":4,\"planItemId\":\"%s\"}".formatted(intro)).andExpect(status().isOk());
        replace(fixture.ownerJwt(), 1, "[]", null).andExpect(status().isOk());
        assertThat(jdbc.queryForMap("SELECT topic, plan_item_id FROM lesson_log WHERE column_id = ?", pair.getId()))
                .containsEntry("topic", "Вступ").containsEntry("plan_item_id", null);
    }

    @Test
    void readsStayWithinTheirStatementBudget() throws Exception {
        for (int day = 0; day < 10; day++) {
            fixture.lesson(MONDAY.plusDays(day), 1, 0, fixture.owner, null);
            fixture.lesson(MONDAY.plusDays(day), 2, 0, fixture.owner, null);
        }
        StringBuilder items = new StringBuilder("[");
        for (int i = 0; i < 30; i++) {
            items.append(i == 0 ? "" : ",").append("{\"title\":\"Тема ").append(i + 1)
                    .append("\",\"kind\":\"OTHER\",\"hours\":").append(i % 2 == 0 ? 2 : 4).append('}');
        }
        replace(fixture.ownerJwt(), 0, items.append(']').toString(), null).andExpect(status().isOk());
        importProgram(TestJwts.importerService(), fixture.stp.getId(), false,
                "{\"topics\":[{\"title\":\"Вступ\",\"kind\":\"LECTURE\",\"hours\":2}]}").andExpect(status().isOk());

        assertThat(withinBudget(get(planPath()))).contains("\"program\":{");
        assertThat(withinBudget(get(planPath().replace("topic-plan", "topic-suggestions")))).contains("Тема 1");
    }

    private String withinBudget(MockHttpServletRequestBuilder request) {
        MvcResult[] result = new MvcResult[1];
        long statements = StatementCounter.count(() -> {
            try {
                result[0] = mvc.perform(request.with(fixture.ownerJwt())).andExpect(status().isOk()).andReturn();
            } catch (Exception e) {
                throw new IllegalStateException(e);
            }
        });
        assertThat(statements).isLessThanOrEqualTo(READ_BUDGET);
        try {
            return ApiTestSupport.body(result[0]);
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }

    private String planPath() {
        return "/api/me/journal/gradebooks/" + fixture.gradebookId + "/topic-plan";
    }

    private ResultActions plan(JwtRequestPostProcessor jwt) throws Exception {
        return mvc.perform(get(planPath()).with(jwt));
    }

    private ResultActions replace(JwtRequestPostProcessor jwt, long version, String items, String reason)
            throws Exception {
        String body = "{\"version\":" + version + ",\"items\":" + items
                + (reason == null ? "" : ",\"reason\":\"" + reason + "\"") + "}";
        return mvc.perform(put(planPath()).with(jwt).contentType(MediaType.APPLICATION_JSON).content(body));
    }

    private ResultActions paste(JwtRequestPostProcessor jwt, boolean dryRun, long version, String text, String mode)
            throws Exception {
        String body = "{\"version\":" + version + ",\"text\":\"" + text + "\""
                + (mode == null ? "" : ",\"mode\":\"" + mode + "\"") + "}";
        return mvc.perform(post(planPath() + "/paste").param("dryRun", String.valueOf(dryRun)).with(jwt)
                .contentType(MediaType.APPLICATION_JSON).content(body));
    }

    private ResultActions copyProgram(JwtRequestPostProcessor jwt, boolean dryRun, long version) throws Exception {
        return mvc.perform(post(planPath() + "/import-program").param("dryRun", String.valueOf(dryRun)).with(jwt)
                .contentType(MediaType.APPLICATION_JSON).content("{\"version\":" + version + "}"));
    }

    private ResultActions importProgram(JwtRequestPostProcessor jwt, UUID disciplineId, boolean dryRun, String body)
            throws Exception {
        return mvc.perform(post("/api/admin/import/journal/disciplines/{id}/topic-plan", disciplineId)
                .param("dryRun", String.valueOf(dryRun)).with(jwt)
                .contentType(MediaType.APPLICATION_JSON).content(body));
    }

    private ResultActions suggestions(JwtRequestPostProcessor jwt) throws Exception {
        return mvc.perform(get(planPath().replace("topic-plan", "topic-suggestions")).with(jwt));
    }

    private ResultActions accept(JwtRequestPostProcessor jwt, String body) throws Exception {
        return mvc.perform(post(planPath().replace("topic-plan", "topic-suggestions/accept")).with(jwt)
                .contentType(MediaType.APPLICATION_JSON).content(body));
    }

    private ResultActions log(UUID columnId, String body) throws Exception {
        return mvc.perform(put("/api/me/journal/columns/{id}/log", columnId).with(fixture.ownerJwt())
                .contentType(MediaType.APPLICATION_JSON).content(body));
    }

    private ResultActions read() throws Exception {
        return mvc.perform(get("/api/me/journal/gradebooks/{id}", fixture.gradebookId).with(fixture.ownerJwt()));
    }

    private static String body(ResultActions actions) throws Exception {
        return ApiTestSupport.body(actions.andExpect(status().isOk()).andReturn());
    }
}
