package ua.vtc.rozklad.core.reports;

import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;
import static ua.vtc.rozklad.core.catalog.ApiTestSupport.id;

import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.web.context.WebApplicationContext;
import ua.vtc.rozklad.contracts.Parity;
import ua.vtc.rozklad.core.catalog.ApiTestSupport;
import ua.vtc.rozklad.core.reports.internal.reconciliation.JournalHealth;
import ua.vtc.rozklad.core.reports.internal.reconciliation.JournalHealth.Issue;
import ua.vtc.rozklad.core.reports.internal.reconciliation.JournalHealth.Row;
import ua.vtc.rozklad.core.reports.internal.reconciliation.ReconciliationService;
import ua.vtc.rozklad.core.support.CoreIntegrationTest;
import ua.vtc.rozklad.core.support.StatementCounter;
import ua.vtc.rozklad.core.support.TestClock;
import ua.vtc.rozklad.core.support.TestJwts;
import ua.vtc.rozklad.core.timetable.TemplateLesson;
import ua.vtc.rozklad.core.timetable.TemplateLessonRepository;
import ua.vtc.rozklad.core.timetable.TimetableVersion;
import ua.vtc.rozklad.core.timetable.TimetableVersionRepository;
import ua.vtc.rozklad.core.timetable.VersionSource;

/**
 * J-10 «Стан журналів» against PostgreSQL, with columns made by the real column sync from a published timetable:
 * the journal's held hours equal the ledger's {@code fact}; an unmarked past pair is listed and opens in the roll
 * call; an orphaned column is listed and breaks the parity; a colleague, an admin without a teacher record and
 * unknown ids are refused; the admin sees the load's disciplines without a gradebook; the statements stay fixed
 * beyond the ledger's own per-group read.
 */
@CoreIntegrationTest
class ReconciliationIT {

    private static final Duration WAIT = Duration.ofSeconds(30);
    private static final String MINE = "/api/me/reports/reconciliation";
    private static final String COLLEGE = "/api/admin/reports/reconciliation";

    @Autowired
    private WebApplicationContext context;

    @Autowired
    private JdbcTemplate jdbc;

    @Autowired
    private TimetableVersionRepository versions;

    @Autowired
    private TemplateLessonRepository templateLessons;

    @Autowired
    private ReconciliationService reconciliation;

    @Autowired
    private TestClock clock;

    private MockMvc mvc;
    private UUID semester;
    private UUID ki2;
    private UUID dk;
    private UUID teacher;
    private UUID colleague;

    @BeforeEach
    void data() throws Exception {
        mvc = ApiTestSupport.mockMvc(context);
        // п'ятниця 20.11.2026, 10:00 за Києвом: 1 пара дня вже скінчилась
        clock.stopAt(Instant.parse("2026-11-20T08:00:00Z"));
        semester = id(create("/api/admin/semesters",
                "{\"number\":1,\"startsOn\":\"2026-09-01\",\"endsOn\":\"2026-12-30\"}").andReturn());
        create("/api/admin/specialties", "{\"letters\":\"КІ\",\"name\":\"Комп’ютерна інженерія\"}");
        ki2 = id(create("/api/admin/groups", "{\"code\":\"4КІ2\"}").andReturn());
        dk = id(create("/api/admin/disciplines", "{\"name\":\"Ділова комунікація\",\"shortName\":\"ДК\"}").andReturn());
        teacher = id(create("/api/admin/teachers", "{\"lastName\":\"Тестенко\",\"shortName\":\"Тестенко\"}")
                .andReturn());
        colleague = id(create("/api/admin/teachers", "{\"lastName\":\"Зразкова\",\"shortName\":\"Зразкова\"}")
                .andReturn());
        jdbc.update("UPDATE teacher SET account_id = ? WHERE id = ?", TestJwts.KRENTSIN_ID, teacher);
        jdbc.update("UPDATE teacher SET account_id = ? WHERE id = ?", TestJwts.NEPYIVODA_ID, colleague);
    }

    @AfterEach
    void cleanUp() {
        clock.reset();
        jdbc.execute("TRUNCATE journal_entry_audit, journal_client_op, student CASCADE");
        ApiTestSupport.cleanDatabase(jdbc);
    }

    @Test
    void theJournalMatchesTheLedgerAndListsUnmarkedPairsThatOpenInTheRollCall() throws Exception {
        load(ki2, dk, 36, teacher);
        publish(List.of(new Slot(ki2, dk, 1, 1, Parity.BOTH, teacher), new Slot(ki2, dk, 5, 1, Parity.BOTH, teacher)));
        awaitColumns(ki2);
        int fact = ledger("fact");
        assertThat(fact).as("the ledger has counted something by 20.11").isPositive();

        Row row = mine().rows().getFirst();
        assertThat(row.journal().heldHours()).as("fact parity").isEqualTo(fact);
        assertThat(row.ledger().fact()).isEqualTo(fact);
        assertThat(row.journal().heldPairs() * 2).isEqualTo(fact);
        assertThat(row.journal().emptyCount()).as("nobody marked anything yet").isEqualTo(row.journal().heldPairs());
        assertThat(row.issues()).containsExactly(Issue.EMPTY_PAIRS);
        // п'ятнична 1 пара (08:30–09:50) вже скінчилась і стоїть першою
        JournalHealth.EmptyPair latest = row.journal().emptyPairs().getFirst();
        assertThat(latest.date()).hasToString("2026-11-20");
        assertThat(latest.pair()).isEqualTo(1);
        assertThat(latest.mine()).isTrue();

        // «Відмітити» веде в перекличку саме цієї пари
        mvc.perform(get("/api/me/journal/now").param("columnId", latest.columnId().toString())
                        .with(TestJwts.teacher()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.pair.date").value("2026-11-20"));

        // позначили пару: вона зникає зі списку, паритет з обліком лишається
        mark(row.gradebookId(), latest.columnId());
        Row after = mine().rows().getFirst();
        assertThat(after.journal().emptyCount()).isEqualTo(row.journal().emptyCount() - 1);
        assertThat(after.journal().markedPairs()).isEqualTo(1);
        assertThat(after.journal().emptyPairs()).extracting(JournalHealth.EmptyPair::columnId)
                .doesNotContain(latest.columnId());
        assertThat(after.journal().heldHours()).isEqualTo(fact);
    }

    @Test
    void anOrphanedColumnIsListedAndBreaksTheParity() throws Exception {
        load(ki2, dk, 36, teacher);
        publish(List.of(new Slot(ki2, dk, 1, 1, Parity.BOTH, teacher)));
        awaitColumns(ki2);
        int fact = ledger("fact");
        UUID column = jdbc.queryForObject("SELECT id FROM journal_column WHERE slot_date = DATE '2026-11-16'",
                UUID.class);
        UUID gradebook = jdbc.queryForObject("SELECT gradebook_id FROM journal_column WHERE id = ?", UUID.class,
                column);
        mark(gradebook, column);
        jdbc.update("UPDATE journal_column SET state = 'ORPHANED' WHERE id = ?", column);

        Row row = mine().rows().getFirst();

        assertThat(row.journal().orphanCount()).isEqualTo(1);
        assertThat(row.journal().orphans().getFirst().columnId()).isEqualTo(column);
        assertThat(row.journal().orphans().getFirst().entries()).isEqualTo(1);
        assertThat(row.journal().heldHours()).isEqualTo(fact - 2);
        assertThat(row.issues()).containsExactly(Issue.EMPTY_PAIRS, Issue.ORPHANED_COLUMNS, Issue.OUT_OF_SYNC);
        mvc.perform(get(COLLEGE).param("groupId", ki2.toString()).with(TestJwts.admin()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.totals.orphanColumns").value(1))
                .andExpect(jsonPath("$.totals.outOfSync").value(1))
                .andExpect(jsonPath("$.rows[0].role").doesNotExist());
    }

    @Test
    void accessAndUnknownIds() throws Exception {
        load(ki2, dk, 36, teacher);
        publish(List.of(new Slot(ki2, dk, 1, 1, Parity.BOTH, teacher)));
        awaitColumns(ki2);
        // навантаження з'явилось після «Створити журнали» і без пар у розкладі
        UUID bzh = id(create("/api/admin/disciplines", "{\"name\":\"Безпека життєдіяльності\",\"shortName\":\"БЖД\"}")
                .andReturn());
        load(ki2, bzh, 20, colleague);

        mvc.perform(get(MINE).with(TestJwts.teacher()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.semester.id").value(semester.toString()))
                .andExpect(jsonPath("$.today").value("2026-11-20"))
                .andExpect(jsonPath("$.hoursPerPair").value(2))
                .andExpect(jsonPath("$.rows.length()").value(1))
                .andExpect(jsonPath("$.rows[0].discipline.shortName").value("ДК"))
                .andExpect(jsonPath("$.rows[0].role").value("OWNER"));
        // колега веде лише БЖД без пар у розкладі: журналу немає, чужий ДК не показано
        mvc.perform(get(MINE).with(TestJwts.user(TestJwts.NEPYIVODA_ID, "nepyivoda", "TEACHER")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.rows").isEmpty());
        mvc.perform(get(MINE).with(TestJwts.admin()))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("ACCOUNT_NOT_LINKED_TO_TEACHER"));
        mvc.perform(get(MINE).param("semesterId", UUID.randomUUID().toString()).with(TestJwts.teacher()))
                .andExpect(status().isNotFound());
        mvc.perform(get(COLLEGE).param("groupId", UUID.randomUUID().toString()).with(TestJwts.admin()))
                .andExpect(status().isNotFound());
        mvc.perform(get(COLLEGE).param("semesterId", "not-a-uuid").with(TestJwts.admin()))
                .andExpect(status().isBadRequest());

        // адмін бачить коледж: БЖД є в навантаженні, але журналу ще немає
        mvc.perform(get(COLLEGE).param("semesterId", semester.toString()).with(TestJwts.admin()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.rows.length()").value(2))
                .andExpect(jsonPath("$.rows[0].discipline.shortName").value("БЖД"))
                .andExpect(jsonPath("$.rows[0].issues").value(org.hamcrest.Matchers.contains("BEHIND_PLAN",
                        "NO_GRADEBOOK")))
                .andExpect(jsonPath("$.totals.behindPlan").value(1))
                .andExpect(jsonPath("$.rows[?(@.discipline.shortName == 'БЖД')].gradebookId").value(
                        org.hamcrest.Matchers.contains((Object) null)));
    }

    /**
     * Three groups cost at most the ledger's one lesson read per extra group: the columns, the topic plans and the
     * names are one statement each whatever the number of gradebooks.
     */
    @Test
    void statementsGrowOnlyByTheLedgersPerGroupRead() throws Exception {
        UUID ki3 = id(create("/api/admin/groups", "{\"code\":\"4КІ3\"}").andReturn());
        UUID ki4 = id(create("/api/admin/groups", "{\"code\":\"4КІ4\"}").andReturn());
        load(ki2, dk, 36, teacher);
        load(ki3, dk, 36, colleague);
        load(ki4, dk, 36, colleague);
        publish(List.of(new Slot(ki2, dk, 1, 1, Parity.BOTH, teacher), new Slot(ki3, dk, 2, 1, Parity.BOTH, colleague),
                new Slot(ki4, dk, 3, 1, Parity.BOTH, colleague)));
        awaitColumns(ki2);
        awaitColumns(ki3);
        awaitColumns(ki4);

        long oneGroup = StatementCounter.count(() -> assertThat(reconciliation
                .forTeacher(TestJwts.KRENTSIN_ID, semester).rows()).hasSize(1));
        long threeGroups = StatementCounter.count(() -> assertThat(reconciliation
                .forTeacher(TestJwts.NEPYIVODA_ID, semester).rows()).hasSize(2));
        long college = StatementCounter.count(() -> assertThat(reconciliation.forAdmin(semester, null).rows())
                .hasSize(3));

        assertThat(oneGroup).as("statements for one group").isLessThanOrEqualTo(24);
        assertThat(threeGroups).as("two groups vs one (%d)", oneGroup).isLessThanOrEqualTo(oneGroup + 1);
        assertThat(college).as("three groups vs one (%d)", oneGroup).isLessThanOrEqualTo(oneGroup + 2);
    }

    private JournalHealth mine() {
        return reconciliation.forTeacher(TestJwts.KRENTSIN_ID, null);
    }

    /** One cell in the column: a comment of a synthetic student. */
    private void mark(UUID gradebook, UUID column) {
        UUID student = UUID.randomUUID();
        jdbc.update("INSERT INTO student (id, last_name, first_name, created_at, updated_at) "
                + "VALUES (?, 'Тестовий', 'Олег', now(), now())", student);
        jdbc.update("INSERT INTO journal_entry (id, gradebook_id, column_id, student_id, comment, updated_by, "
                + "created_at, updated_at) VALUES (?, ?, ?, ?, 'був', 'test', now(), now())",
                UUID.randomUUID(), gradebook, column, student);
    }

    private void awaitColumns(UUID group) {
        await().atMost(WAIT).untilAsserted(() -> assertThat(jdbc.queryForObject("""
                SELECT count(*) FROM journal_column c JOIN gradebook g ON g.id = c.gradebook_id
                WHERE g.group_id = ? AND c.kind = 'LESSON'""", Long.class, group)).isPositive());
    }

    /** The accounting row of 4КІ2 ДК. */
    private int ledger(String field) throws Exception {
        MvcResult result = mvc.perform(get("/api/admin/accounting").param("semesterId", semester.toString())
                        .param("groupId", ki2.toString()).with(TestJwts.admin()))
                .andExpect(status().isOk())
                .andReturn();
        return ApiTestSupport.<List<Integer>>read(result, "$[?(@.discipline.shortName == 'ДК')]." + field).getFirst();
    }

    private void load(UUID group, UUID discipline, int plannedHours, UUID owner) throws Exception {
        UUID item = id(create("/api/admin/load", """
                {"semesterId":"%s","groupId":"%s","disciplineId":"%s","hoursPerWeek":2,"plannedHours":%d}"""
                .formatted(semester, group, discipline, plannedHours))
                .andExpect(status().isCreated()).andReturn());
        jdbc.update("INSERT INTO load_item_teacher (id, load_item_id, teacher_id, subgroup_number) "
                + "VALUES (gen_random_uuid(), ?, ?, 0)",
                item, owner);
    }

    private void publish(List<Slot> slots) throws Exception {
        TimetableVersion version = versions.save(new TimetableVersion(semester, "Розклад", VersionSource.IMPORT));
        for (Slot slot : slots) {
            TemplateLesson lesson = new TemplateLesson(version.getId(), slot.weekday(), slot.pair(), slot.parity(),
                    slot.group(), 0, slot.discipline());
            lesson.setTeacherId(slot.teacher());
            templateLessons.save(lesson);
        }
        mvc.perform(post("/api/admin/timetable/versions/{id}/publish", version.getId()).with(TestJwts.admin())
                        .contentType(MediaType.APPLICATION_JSON).content("{\"effectiveFrom\":\"2026-09-01\"}"))
                .andExpect(status().isOk());
        // the dispatcher's «Створити журнали» (it also syncs); the publication's own async sync may race it harmlessly
        mvc.perform(post("/api/admin/journal/semesters/{id}/gradebooks", semester).with(TestJwts.admin()))
                .andExpect(status().isOk());
    }

    private ResultActions create(String path, String json) throws Exception {
        return mvc.perform(post(path).with(TestJwts.admin()).contentType(MediaType.APPLICATION_JSON).content(json));
    }

    private record Slot(UUID group, UUID discipline, int weekday, int pair, Parity parity, UUID teacher) {
    }
}
