package ua.vtc.rozklad.core.journal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;
import static org.hamcrest.Matchers.contains;
import static org.hamcrest.Matchers.hasSize;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;
import static ua.vtc.rozklad.core.catalog.ApiTestSupport.id;

import jakarta.persistence.EntityManager;
import jakarta.persistence.EntityManagerFactory;
import java.math.BigDecimal;
import java.sql.Timestamp;
import java.time.Duration;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.hibernate.SessionFactory;
import org.hibernate.stat.Statistics;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.JwtRequestPostProcessor;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.context.WebApplicationContext;
import ua.vtc.rozklad.core.calendar.PeriodKind;
import ua.vtc.rozklad.core.catalog.ApiTestSupport;
import ua.vtc.rozklad.core.journal.internal.GradebookService;
import ua.vtc.rozklad.core.shared.domain.Ids;
import ua.vtc.rozklad.core.support.CoreIntegrationTest;
import ua.vtc.rozklad.core.support.TestClock;
import ua.vtc.rozklad.core.support.TestJwts;

/**
 * Control periods (КП, J-01) on PostgreSQL: a calendar period of the builtin kind gives the gradebook a «КП1» column
 * at its last day through the {@code schedule.changed} listener; a moved period re-anchors it and keeps the
 * overrides; a deleted one leaves it read-only (detached). The computation endpoint with its errors (409 stale, 422
 * reason, 403 curator), derived values and the {@code range} of the gradebook read, the read's statement budget and
 * the {@link ControlPeriods} facade.
 */
@CoreIntegrationTest
class JournalControlPeriodIT {

    /** The gradebook read's budget (GradebookReadIT): a КП column adds one statement (its configuration). */
    private static final long READ_BUDGET = 12;
    private static final Duration WAIT = Duration.ofSeconds(30);
    private static final String PERIODS = "/api/admin/calendar-periods";
    private static final String COMPUTATION = "/api/me/journal/columns/{columnId}/computation";
    private static final String READ = "/api/me/journal/gradebooks/{id}";
    private static final LocalDate KP_START = LocalDate.of(2026, 9, 1);
    private static final LocalDate KP_END = LocalDate.of(2026, 10, 30);

    @Autowired
    private WebApplicationContext context;

    @Autowired
    private TransactionTemplate transaction;

    @Autowired
    private EntityManager entityManager;

    @Autowired
    private EntityManagerFactory entityManagerFactory;

    @Autowired
    private JdbcTemplate jdbc;

    @Autowired
    private TestClock clock;

    @Autowired
    private GradebookService gradebookService;

    @Autowired
    private ControlPeriods controlPeriods;

    private MockMvc mvc;
    private JournalFixture fixture;
    private List<UUID> students;
    private UUID module;
    private UUID test;
    private UUID later;

    @BeforeEach
    void gradebook() {
        clock.stopAt(JournalFixture.NOW);
        mvc = ApiTestSupport.mockMvc(context);
        fixture = new JournalFixture(transaction, entityManager, jdbc).create();
        students = fixture.students(3, fixture.semester.getStartsOn());
        // власні стовпці: синхронізація з розкладом їх не чіпає
        module = ownColumn(ColumnKind.MODULE, "Модуль 1", LocalDate.of(2026, 10, 5));
        test = ownColumn(ColumnKind.CONTROL, "Контрольна 1", LocalDate.of(2026, 10, 12));
        later = ownColumn(ColumnKind.OTHER, "Залік-тест", LocalDate.of(2026, 11, 10));
        grade(module, students.get(0), 10);
        grade(test, students.get(0), 11);
        grade(module, students.get(1), 7);
        grade(later, students.get(1), 2);
    }

    @AfterEach
    void cleanUp() {
        clock.reset();
        fixture.cleanUp();
    }

    @Test
    void theCalendarMakesMovesAndDetachesTheColumnAndTheOverrideStays() throws Exception {
        UUID period = createPeriod(KP_END);
        UUID column = awaitColumn();

        assertThat(jdbc.queryForMap("""
                SELECT kind, state, title, anchor_date, position, subgroup_number, counts_in_average
                FROM journal_column WHERE id = ?""", column)).containsAllEntriesOf(Map.of(
                "kind", "CONTROL_PERIOD", "state", "ACTIVE", "title", "КП1",
                "anchor_date", java.sql.Date.valueOf(KP_END), "position", 901, "subgroup_number", 0,
                "counts_in_average", false));
        readGradebook(fixture.ownerJwt(), null)
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.range").value("all"))
                .andExpect(jsonPath("$.controlPeriods", hasSize(1)))
                .andExpect(jsonPath("$.controlPeriods[0].columnId").value(column.toString()))
                .andExpect(jsonPath("$.controlPeriods[0].number").value(1))
                .andExpect(jsonPath("$.controlPeriods[0].periodTitle").value("Перший контрольний період"))
                .andExpect(jsonPath("$.controlPeriods[0].endsOn").value("2026-10-30"))
                .andExpect(jsonPath("$.controlPeriods[0].detached").value(false))
                .andExpect(jsonPath("$.controlPeriods[0].range").value("kp1"))
                .andExpect(jsonPath("$.derived", hasSize(2)))
                .andExpect(jsonPath("$.derived[?(@.studentId == '%s')].value".formatted(students.get(0)))
                        .value(contains(11)))
                .andExpect(jsonPath("$.derived[?(@.studentId == '%s')].value".formatted(students.get(1)))
                        .value(contains(7)));

        long version = configVersion(column);
        updateComputation(fixture.ownerJwt(), column, """
                {"version":%d,"mode":"PERIOD_AUTO","includeKinds":["LESSON","MODULE","CONTROL"],
                 "rounding":"HALF_UP","decimals":0,"minGrades":1,
                 "overrides":[{"studentId":"%s","grade":8,"reason":"Перескладання модуля"}]}"""
                .formatted(version, students.get(1)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.students[?(@.studentId == '%s')].status".formatted(students.get(1)))
                        .value(contains("OVERRIDDEN")));

        // період подовжили назад до 23.10: стовпець переїжджає, ручне значення лишається
        movePeriod(period, LocalDate.of(2026, 10, 23));
        await().atMost(WAIT).untilAsserted(() -> assertThat(jdbc.queryForObject(
                "SELECT anchor_date FROM journal_column WHERE id = ?", LocalDate.class, column))
                .isEqualTo(LocalDate.of(2026, 10, 23)));
        assertThat(jdbc.queryForObject("SELECT grade FROM journal_entry WHERE column_id = ? AND student_id = ?",
                Integer.class, column, students.get(1))).isEqualTo(8);
        readGradebook(fixture.ownerJwt(), null)
                .andExpect(jsonPath("$.controlPeriods[0].endsOn").value("2026-10-23"))
                .andExpect(jsonPath("$.derived[?(@.studentId == '%s')].overridden".formatted(students.get(1)))
                        .value(contains(true)))
                .andExpect(jsonPath("$.derived[?(@.studentId == '%s')].reason".formatted(students.get(1)))
                        .value(contains("Перескладання модуля")));

        // період видалили: стовпець лишається лише для перегляду, з останніми межами
        mvc.perform(delete(PERIODS + "/{id}", period).with(TestJwts.admin())).andExpect(status().isNoContent());
        await().atMost(WAIT).untilAsserted(() -> assertThat(jdbc.queryForObject(
                "SELECT state FROM journal_column WHERE id = ?", String.class, column)).isEqualTo("ORPHANED"));
        assertThat(jdbc.queryForObject("SELECT detached FROM control_period_config WHERE column_id = ?",
                Boolean.class, column)).isTrue();
        mvc.perform(get(COMPUTATION, column).with(fixture.ownerJwt()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.detached").value(true))
                .andExpect(jsonPath("$.editable").value(false))
                .andExpect(jsonPath("$.endsOn").value("2026-10-23"));
        updateComputation(fixture.ownerJwt(), column, """
                {"version":%d,"mode":"PERIOD_AUTO","includeKinds":["MODULE"],"rounding":"HALF_UP","decimals":0,
                 "minGrades":1}""".formatted(configVersion(column)))
                .andExpect(status().isUnprocessableContent())
                .andExpect(jsonPath("$.code").value("COLUMN_ORPHANED"));
        assertThat(controlPeriods.valuesOf(List.of(fixture.gradebookId)).get(fixture.gradebookId))
                .allSatisfy(value -> assertThat(value.detached()).isTrue());

        // відокремлений КП власник може прибрати
        long columnVersion = jdbc.queryForObject("SELECT version FROM journal_column WHERE id = ?", Long.class,
                column);
        mvc.perform(delete(READ + "/columns/{column}", fixture.gradebookId, column).param("withEntries", "true")
                        .param("version", Long.toString(columnVersion)).with(fixture.ownerJwt()))
                .andExpect(status().isNoContent());
        assertThat(jdbc.queryForObject("SELECT count(*) FROM control_period_config WHERE gradebook_id = ?",
                Long.class, fixture.gradebookId)).isZero();
    }

    @Test
    void theComputationIsReadByTheGradebookAndChangedOnlyByItsOwner() throws Exception {
        createPeriod(KP_END);
        UUID column = awaitColumn();

        mvc.perform(get(COMPUTATION, column).with(fixture.ownerJwt()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.title").value("КП1"))
                .andExpect(jsonPath("$.mode").value("PERIOD_AUTO"))
                .andExpect(jsonPath("$.rounding").value("HALF_UP"))
                .andExpect(jsonPath("$.minGrades").value(1))
                .andExpect(jsonPath("$.scale").value("TWELVE"))
                .andExpect(jsonPath("$.editable").value(true))
                .andExpect(jsonPath("$.overridable", hasSize(3)))
                .andExpect(jsonPath("$.columns[?(@.id == '%s')].included".formatted(module)).value(contains(true)))
                .andExpect(jsonPath("$.columns[?(@.id == '%s')].exclusion".formatted(later))
                        .value(contains("OUTSIDE_PERIOD")))
                .andExpect(jsonPath("$.students[?(@.studentId == '%s')].average".formatted(students.get(0)))
                        .value(contains(10.5)));
        mvc.perform(get(COMPUTATION, column).with(fixture.curatorJwt()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.editable").value(false))
                .andExpect(jsonPath("$.overridable", hasSize(0)));
        mvc.perform(get(COMPUTATION, column).with(fixture.strangerJwt())).andExpect(status().isForbidden());
        mvc.perform(get(COMPUTATION, column)).andExpect(status().isUnauthorized());
        mvc.perform(get(COMPUTATION, module).with(fixture.ownerJwt()))
                .andExpect(status().isUnprocessableContent())
                .andExpect(jsonPath("$.code").value("COLUMN_NOT_CONTROL_PERIOD"));
        mvc.perform(get(COMPUTATION, UUID.randomUUID()).with(fixture.ownerJwt())).andExpect(status().isNotFound());

        long version = configVersion(column);
        String floorOneDecimal = """
                {"version":%d,"mode":"PERIOD_AUTO","includeKinds":["MODULE","CONTROL"],"rounding":"FLOOR",
                 "decimals":1,"minGrades":1,"marked":[{"columnId":"%s","included":true}]%s}""";
        updateComputation(fixture.curatorJwt(), column, floorOneDecimal.formatted(version, later, ""))
                .andExpect(status().isForbidden());
        updateComputation(fixture.ownerJwt(), column, floorOneDecimal.formatted(version, column, ""))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("marked[0].columnId"));
        updateComputation(fixture.ownerJwt(), column, floorOneDecimal.formatted(version, later,
                        ",\"overrides\":[{\"studentId\":\"%s\",\"grade\":9}]".formatted(students.get(2))))
                .andExpect(status().isUnprocessableContent())
                .andExpect(jsonPath("$.code").value("OVERRIDE_REASON_REQUIRED"));
        updateComputation(fixture.ownerJwt(), column, floorOneDecimal.formatted(version, later,
                        ",\"overrides\":[{\"studentId\":\"%s\",\"grade\":13,\"reason\":\"Довідка\"}]"
                                .formatted(students.get(2))))
                .andExpect(status().isUnprocessableContent())
                .andExpect(jsonPath("$.code").value("GRADE_OUT_OF_SCALE"));
        assertThat(configVersion(column)).as("нічого не збережено").isEqualTo(version);
        long revision = fixture.revision();

        updateComputation(fixture.ownerJwt(), column, floorOneDecimal.formatted(version, later, ""))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.rounding").value("FLOOR"))
                .andExpect(jsonPath("$.version").value(version + 1))
                .andExpect(jsonPath("$.columns[?(@.id == '%s')].ticked".formatted(later)).value(contains(true)))
                // (7 + 2) / 2 = 4,5
                .andExpect(jsonPath("$.students[?(@.studentId == '%s')].value".formatted(students.get(1)))
                        .value(contains(4.5)));
        assertThat(fixture.revision()).isGreaterThan(revision);
        assertThat(jdbc.queryForObject("""
                SELECT count(*) FROM journal_entry_audit
                WHERE gradebook_id = ? AND column_id = ? AND op = 'CONFIG' AND after ->> 'rounding' = 'FLOOR'""",
                Long.class, fixture.gradebookId, column)).isEqualTo(1);
        updateComputation(fixture.ownerJwt(), column, floorOneDecimal.formatted(version, later, ""))
                .andExpect(status().isConflict());

        // ручне значення з чужою версією клітинки — 409, адміністратор — лише з причиною
        String override = """
                {"version":%d,"mode":"PERIOD_AUTO","includeKinds":["MODULE","CONTROL"],"rounding":"FLOOR",
                 "decimals":1,"minGrades":1,"marked":[{"columnId":"%s","included":true}],
                 "overrides":[{"studentId":"%s","grade":9,"reason":"Індивідуальний графік"%s}]%s}""";
        updateComputation(fixture.ownerJwt(), column, override.formatted(version + 1, later, students.get(2),
                ",\"baseVersion\":4", "")).andExpect(status().isConflict());
        updateComputation(TestJwts.admin(), column, override.formatted(version + 1, later, students.get(2), "", ""))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("reason"));
        updateComputation(TestJwts.admin(), column, override.formatted(version + 1, later, students.get(2), "",
                        ",\"reason\":\"Службова записка №7\""))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.students[?(@.studentId == '%s')].override.grade".formatted(students.get(2)))
                        .value(contains(9)));
        assertThat(jdbc.queryForObject("""
                SELECT count(*) FROM journal_entry_audit
                WHERE column_id = ? AND student_id = ? AND op = 'CREATE' AND reason = 'Службова записка №7'""",
                Long.class, column, students.get(2))).isEqualTo(1);

        // з причиною ручне значення можна й зняти
        long entryVersion = jdbc.queryForObject("SELECT version FROM journal_entry WHERE column_id = ? "
                + "AND student_id = ?", Long.class, column, students.get(2));
        updateComputation(fixture.ownerJwt(), column, override.formatted(version + 1, later, students.get(2),
                        ",\"baseVersion\":%d".formatted(entryVersion), "")
                        .replace("\"grade\":9,", "\"grade\":null,"))
                .andExpect(status().isOk());
        assertThat(jdbc.queryForObject("SELECT count(*) FROM journal_entry WHERE column_id = ?", Long.class, column))
                .isZero();

        Map<UUID, List<ControlPeriodValue>> values = controlPeriods.valuesOf(List.of(fixture.gradebookId,
                UUID.randomUUID()));
        assertThat(values).containsOnlyKeys(fixture.gradebookId);
        assertThat(values.get(fixture.gradebookId)).extracting(ControlPeriodValue::studentId,
                        ControlPeriodValue::value, ControlPeriodValue::status)
                .containsExactlyInAnyOrder(
                        org.assertj.core.groups.Tuple.tuple(students.get(0), new BigDecimal("10.5"),
                                ControlPeriodStatus.COMPUTED),
                        org.assertj.core.groups.Tuple.tuple(students.get(1), new BigDecimal("4.5"),
                                ControlPeriodStatus.COMPUTED));
    }

    @Test
    void theRangeNarrowsTheReadToAControlPeriod() throws Exception {
        createPeriod(KP_END);
        UUID column = awaitColumn();

        readGradebook(fixture.ownerJwt(), "kp1")
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.range").value("kp1"))
                .andExpect(jsonPath("$.columns[*].id").value(org.hamcrest.Matchers.containsInAnyOrder(
                        module.toString(), test.toString(), column.toString())))
                .andExpect(jsonPath("$.entries", hasSize(3)))
                .andExpect(jsonPath("$.derived", hasSize(2)))
                .andExpect(jsonPath("$.students", hasSize(3)));
        // «усе»: три стовпці, КП і підсумкова, яку синхронізація додає наприкінці семестру (3-1a)
        readGradebook(fixture.ownerJwt(), "ALL")
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.range").value("all"))
                .andExpect(jsonPath("$.columns", hasSize(5)))
                .andExpect(jsonPath("$.columns[4].kind").value("SEMESTER_FINAL"));
        readGradebook(fixture.ownerJwt(), "kp2")
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("range"));
        readGradebook(fixture.ownerJwt(), "semester")
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("range"));
    }

    @Test
    void aGradebookWithAControlPeriodReadsWithinTheBudget() throws Exception {
        createPeriod(KP_END);
        awaitColumn();
        // ще кілька студентів і стовпців: кількість запитів від них не залежить
        List<UUID> more = fixture.students(10, fixture.semester.getStartsOn());
        for (int i = 0; i < 10; i++) {
            UUID extra = ownColumn(ColumnKind.OTHER, "Опитування " + (i + 1), LocalDate.of(2026, 9, 7).plusDays(i));
            for (UUID student : more) {
                grade(extra, student, 1 + (i + more.indexOf(student)) % 12);
            }
        }

        Statistics statistics = entityManagerFactory.unwrap(SessionFactory.class).getStatistics();
        boolean enabled = statistics.isStatisticsEnabled();
        statistics.setStatisticsEnabled(true);
        statistics.clear();
        try {
            readGradebook(fixture.ownerJwt(), null).andExpect(status().isOk())
                    .andExpect(jsonPath("$.derived", hasSize(12)));
            assertThat(statistics.getPrepareStatementCount()).isLessThanOrEqualTo(READ_BUDGET);
        } finally {
            statistics.setStatisticsEnabled(enabled);
        }
    }

    @Test
    void aControlPeriodColumnIsTheCalendarsNotTheTeachers() throws Exception {
        createPeriod(KP_END);
        UUID column = awaitColumn();
        String path = READ + "/columns";

        mvc.perform(post(path, fixture.gradebookId).with(fixture.ownerJwt()).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"kind\":\"CONTROL_PERIOD\",\"title\":\"КП2\",\"date\":\"2026-12-25\"}"))
                .andExpect(status().isUnprocessableContent())
                .andExpect(jsonPath("$.code").value("COLUMN_KIND_NOT_SUPPORTED"));
        long version = jdbc.queryForObject("SELECT version FROM journal_column WHERE id = ?", Long.class, column);
        mvc.perform(put(path + "/{column}", fixture.gradebookId, column).with(fixture.ownerJwt())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"kind\":\"CONTROL_PERIOD\",\"title\":\"Мій КП\",\"version\":%d}".formatted(version)))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("colour"));
        mvc.perform(put(path + "/{column}", fixture.gradebookId, column).with(fixture.ownerJwt())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"kind\":\"CONTROL_PERIOD\",\"colour\":\"green\",\"version\":%d}"
                                .formatted(version)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.title").value("КП1"))
                .andExpect(jsonPath("$.colour").value("green"));
        mvc.perform(delete(path + "/{column}", fixture.gradebookId, column).param("version",
                        Long.toString(version + 1)).with(fixture.ownerJwt()))
                .andExpect(status().isUnprocessableContent())
                .andExpect(jsonPath("$.code").value("COLUMN_NOT_CUSTOM"));

        // повторна синхронізація нічого не змінює
        long revision = fixture.revision();
        gradebookService.resync(fixture.gradebookId);
        assertThat(fixture.revision()).isEqualTo(revision);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM journal_column WHERE gradebook_id = ? "
                + "AND kind = 'CONTROL_PERIOD'", Long.class, fixture.gradebookId)).isEqualTo(1);
    }

    @Test
    void aBatchGradeInAControlPeriodColumnNeedsAReason() throws Exception {
        createPeriod(KP_END);
        UUID column = awaitColumn();
        String batch = READ + "/entries/batch";
        String op = "{\"opId\":\"%s\",\"columnId\":\"%s\",\"studentId\":\"%s\",\"grade\":9%s}";

        mvc.perform(post(batch, fixture.gradebookId).with(fixture.ownerJwt()).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"atomic\":false,\"source\":\"GRID\",\"ops\":[%s]}".formatted(
                                op.formatted(UUID.randomUUID(), column, students.get(0), ""))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.results[0].problem.code").value("OVERRIDE_REASON_REQUIRED"));
        assertThat(jdbc.queryForObject("SELECT count(*) FROM journal_entry WHERE column_id = ?", Long.class, column))
                .isZero();

        mvc.perform(post(batch, fixture.gradebookId).with(fixture.ownerJwt()).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"atomic\":false,\"source\":\"GRID\",\"ops\":[%s]}".formatted(
                                op.formatted(UUID.randomUUID(), column, students.get(0),
                                        ",\"overrideReason\":\"Перескладання модуля\""))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.results[0].status").value("APPLIED"));
    }

    private UUID createPeriod(LocalDate endsOn) throws Exception {
        return id(mvc.perform(post(PERIODS).with(TestJwts.admin()).contentType(MediaType.APPLICATION_JSON)
                        .content(period(endsOn, null)))
                .andExpect(status().isCreated())
                .andReturn());
    }

    private void movePeriod(UUID period, LocalDate endsOn) throws Exception {
        mvc.perform(put(PERIODS + "/{id}", period).with(TestJwts.admin()).contentType(MediaType.APPLICATION_JSON)
                        .content(period(endsOn, 0L)))
                .andExpect(status().isOk());
    }

    private String period(LocalDate endsOn, Long version) {
        return """
                {"semesterId":"%s","kindId":"%s","title":"Перший контрольний період","startsOn":"%s","endsOn":"%s"%s}"""
                .formatted(fixture.semester.getId(), PeriodKind.CONTROL_PERIOD_ID, KP_START, endsOn,
                        version == null ? "" : ",\"version\":" + version);
    }

    /** The КП column the listener makes after the calendar edit commits. */
    private UUID awaitColumn() {
        await().atMost(WAIT).untilAsserted(() -> assertThat(jdbc.queryForObject(
                "SELECT count(*) FROM control_period_config WHERE gradebook_id = ?", Long.class,
                fixture.gradebookId)).isEqualTo(1));
        return jdbc.queryForObject("SELECT column_id FROM control_period_config WHERE gradebook_id = ?", UUID.class,
                fixture.gradebookId);
    }

    private long configVersion(UUID column) {
        return jdbc.queryForObject("SELECT version FROM control_period_config WHERE column_id = ?", Long.class,
                column);
    }

    private ResultActions readGradebook(JwtRequestPostProcessor jwt, String range) throws Exception {
        var request = get(READ, fixture.gradebookId).with(jwt);
        return mvc.perform(range == null ? request : request.param("range", range));
    }

    private ResultActions updateComputation(JwtRequestPostProcessor jwt, UUID column, String json)
            throws Exception {
        return mvc.perform(put(COMPUTATION, column).with(jwt).contentType(MediaType.APPLICATION_JSON).content(json));
    }

    private UUID ownColumn(ColumnKind kind, String title, LocalDate date) {
        return transaction.execute(status -> {
            JournalColumn column = JournalColumn.custom(fixture.gradebookId, kind, 0, date, 101);
            column.describe(title, title.substring(0, Math.min(title.length(), 10)), date, 101, 0, null,
                    kind != ColumnKind.LAB);
            entityManager.persist(column);
            return column.getId();
        });
    }

    private void grade(UUID column, UUID student, int grade) {
        Timestamp now = Timestamp.from(JournalFixture.NOW);
        jdbc.update("""
                INSERT INTO journal_entry (id, gradebook_id, column_id, student_id, grade, updated_by, created_at,
                                           updated_at, version)
                VALUES (?, ?, ?, ?, ?, 'Кренцін М.Д.', ?, ?, 0)""", Ids.newId(), fixture.gradebookId, column, student,
                grade, now, now);
    }
}
