package ua.vtc.rozklad.core.journal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.contains;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import jakarta.persistence.EntityManager;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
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
import ua.vtc.rozklad.core.catalog.ApiTestSupport;
import ua.vtc.rozklad.core.catalog.Discipline;
import ua.vtc.rozklad.core.journal.internal.JournalAccess;
import ua.vtc.rozklad.core.support.CoreIntegrationTest;
import ua.vtc.rozklad.core.support.TestClock;
import ua.vtc.rozklad.core.support.TestJwts;

/**
 * Grade scales (OWNER-FEEDBACK D-F1) over HTTP: the college default (5) validates the cells of a gradebook without
 * its own scale; the owner changes the scale only before the first grade, ADMIN later with a reason and only when
 * every grade fits; a new default pins the gradebooks that already hold grades; discipline defaults; the settings'
 * optimistic lock and validation; the read API for the rating.
 */
@CoreIntegrationTest
class GradeScaleIT {

    private static final LocalDate THURSDAY = LocalDate.of(2026, 11, 19);
    private static final String SETTINGS = "/api/admin/journal/settings";
    private static final String CONVERSION = """
            {"twelve":[{"from":1,"to":3,"value":2},{"from":4,"to":6,"value":3},{"from":7,"to":9,"value":4},
            {"from":10,"to":12,"value":5}],"hundred":[{"from":0,"to":59,"value":2},{"from":60,"to":74,"value":3},
            {"from":75,"to":89,"value":4},{"from":90,"to":100,"value":5}]}""";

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
    private JournalGradeScales scales;

    @Autowired
    private JournalAccess journalAccess;

    private MockMvc mvc;
    private JournalFixture fixture;
    private UUID student;
    private JournalColumn pair;

    @BeforeEach
    void gradebookOnTheCollegeDefault() {
        clock.stopAt(JournalFixture.NOW);
        mvc = ApiTestSupport.mockMvc(context);
        fixture = new JournalFixture(transaction, entityManager, jdbc).create();
        jdbc.update("UPDATE gradebook SET grade_scale = NULL WHERE id = ?", fixture.gradebookId);
        student = fixture.students(1, fixture.semester.getStartsOn()).getFirst();
        pair = fixture.lesson(THURSDAY, 1, 0, fixture.owner, null);
    }

    @AfterEach
    void cleanUp() {
        jdbc.update("UPDATE journal_setting SET default_grade_scale = 'FIVE', rating_conversion = CAST(? AS jsonb), "
                + "teachers_see_group_journals = true", CONVERSION);
        clock.reset();
        fixture.cleanUp();
    }

    @Test
    void theOwnerPicksTheScaleBeforeTheFirstGradeAndAdminChangesItLaterWithAReason() throws Exception {
        read(fixture.ownerJwt()).andExpect(jsonPath("$.scale.scale").value("FIVE"))
                .andExpect(jsonPath("$.scale.source").value("COLLEGE"))
                .andExpect(jsonPath("$.scale.max").value(5))
                .andExpect(jsonPath("$.scale.changeable").value(true))
                .andExpect(jsonPath("$.gradebook.gradeScale").value("FIVE"));
        batch(fixture.ownerJwt(), 9).andExpect(jsonPath("$.results[0].problem.code").value("GRADE_OUT_OF_SCALE"))
                .andExpect(jsonPath("$.results[0].problem.detail").value("Оцінка — ціле число від 1 до 5."));

        long version = version();
        scale(fixture.ownerJwt(), "\"TWELVE\"", version - 1, null).andExpect(status().isConflict());
        scale(fixture.ownerJwt(), "\"TWELVE\"", version, null).andExpect(status().isOk())
                .andExpect(jsonPath("$.scale").value("TWELVE"))
                .andExpect(jsonPath("$.source").value("GRADEBOOK"))
                .andExpect(jsonPath("$.version").value(version + 1));
        batch(fixture.ownerJwt(), 9).andExpect(jsonPath("$.results[0].status").value("APPLIED"));
        read(fixture.ownerJwt()).andExpect(jsonPath("$.scale.hasGrades").value(true))
                .andExpect(jsonPath("$.scale.changeable").value(false));

        scale(fixture.ownerJwt(), "null", version(), null).andExpect(status().isUnprocessableContent())
                .andExpect(jsonPath("$.code").value("GRADE_SCALE_LOCKED"));
        scale(fixture.curatorJwt(), "null", version(), null).andExpect(status().isForbidden());
        scale(TestJwts.admin(), "\"FIVE\"", version(), null).andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("reason"));
        scale(TestJwts.admin(), "\"FIVE\"", version(), "Наказ про 5-бальну шкалу")
                .andExpect(status().isUnprocessableContent())
                .andExpect(jsonPath("$.code").value("GRADES_OUT_OF_NEW_SCALE"))
                .andExpect(jsonPath("$.outside").value(1));
        scale(TestJwts.admin(), "\"HUNDRED\"", version(), "Наказ про 100-бальну шкалу").andExpect(status().isOk())
                .andExpect(jsonPath("$.scale").value("HUNDRED"));
        assertThat(jdbc.queryForList("""
                        SELECT after ->> 'gradeScale' FROM journal_entry_audit
                        WHERE gradebook_id = ? AND op = 'CONFIG' AND column_id IS NULL ORDER BY at""", String.class,
                fixture.gradebookId)).containsExactlyInAnyOrder("TWELVE", "HUNDRED");
        assertThat(scales.scalesOf(List.of(fixture.gradebookId, UUID.randomUUID())))
                .isEqualTo(Map.of(fixture.gradebookId, GradeScale.HUNDRED));
    }

    @Test
    void aNewCollegeDefaultKeepsTheFormerScaleOfGradebooksWithGrades() throws Exception {
        Discipline other = fixture.schedule.discipline("ОКМ", "Основи комп'ютерного моделювання");
        UUID empty = fixture.gradebook(other);
        jdbc.update("UPDATE gradebook SET grade_scale = NULL WHERE id = ?", empty);
        batch(fixture.ownerJwt(), 4).andExpect(jsonPath("$.results[0].status").value("APPLIED"));

        settings().andExpect(status().isOk())
                .andExpect(jsonPath("$.defaultGradeScale").value("FIVE"))
                .andExpect(jsonPath("$.teachersSeeGroupJournals").value(true))
                .andExpect(jsonPath("$.allowedScales", contains("FIVE", "TWELVE", "HUNDRED")))
                .andExpect(jsonPath("$.ratingConversion.twelve[0].value").value(2));
        long version = settingsVersion();

        saveSettings("TWELVE", version + 5).andExpect(status().isConflict());
        saveSettings("TWELVE", version).andExpect(status().isOk())
                .andExpect(jsonPath("$.defaultGradeScale").value("TWELVE"))
                .andExpect(jsonPath("$.pinnedGradebooks").value(1))
                .andExpect(jsonPath("$.version").value(version + 1));

        assertThat(scales.collegeDefault()).isEqualTo(GradeScale.TWELVE);
        assertThat(scales.scalesOf(List.of(fixture.gradebookId, empty)))
                .isEqualTo(Map.of(fixture.gradebookId, GradeScale.FIVE, empty, GradeScale.TWELVE));
        read(fixture.ownerJwt()).andExpect(jsonPath("$.scale.scale").value("FIVE"))
                .andExpect(jsonPath("$.scale.source").value("GRADEBOOK"));
        mvc.perform(put(SETTINGS).with(fixture.ownerJwt()).contentType(MediaType.APPLICATION_JSON).content("{}"))
                .andExpect(status().isForbidden());
    }

    /**
     * A cell batch that waited for the gradebook lock of a default change validates against the new default: the
     * scale is read after the lock, not by the statement that waited, whose snapshot predates the change.
     */
    @Test
    void aBatchThatWaitedForADefaultChangeReadsTheNewDefault() throws Exception {
        ExecutorService executor = Executors.newFixedThreadPool(2);
        CountDownLatch locked = new CountDownLatch(1);
        CountDownLatch release = new CountDownLatch(1);
        try {
            // як pin() у GradeScaleService: замикає журнал, потім міняє типову шкалу коледжу
            Future<?> admin = executor.submit(() -> transaction.executeWithoutResult(status -> {
                jdbc.queryForList("SELECT id FROM gradebook WHERE id = ? FOR UPDATE", fixture.gradebookId);
                locked.countDown();
                awaitLatch(release);
                jdbc.update("UPDATE journal_setting SET default_grade_scale = 'TWELVE'");
            }));
            assertThat(locked.await(10, TimeUnit.SECONDS)).isTrue();
            Future<GradeScale> cells = executor.submit(() -> transaction.execute(status ->
                    journalAccess.lockForCells(fixture.gradebookId).scale()));
            awaitLockWaiter();
            release.countDown();
            admin.get(10, TimeUnit.SECONDS);

            assertThat(cells.get(10, TimeUnit.SECONDS)).isEqualTo(GradeScale.TWELVE);
        } finally {
            release.countDown();
            executor.shutdownNow();
        }
    }

    @Test
    void aDisciplineDefaultSitsBetweenTheCollegeAndTheGradebook() throws Exception {
        String path = "/api/admin/journal/discipline-grade-scales/{id}";
        mvc.perform(put(path, fixture.stp.getId()).with(TestJwts.admin()).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"gradeScale\":\"TWELVE\",\"version\":3}"))
                .andExpect(status().isConflict());
        mvc.perform(put(path, fixture.stp.getId()).with(TestJwts.admin()).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"gradeScale\":\"TWELVE\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.discipline.shortName").value("СТП"))
                .andExpect(jsonPath("$.gradeScale").value("TWELVE"))
                .andExpect(jsonPath("$.version").value(0))
                .andExpect(jsonPath("$.pinnedGradebooks").value(0));
        read(fixture.ownerJwt()).andExpect(jsonPath("$.scale.scale").value("TWELVE"))
                .andExpect(jsonPath("$.scale.source").value("DISCIPLINE"));
        batch(fixture.ownerJwt(), 11).andExpect(jsonPath("$.results[0].status").value("APPLIED"));
        mvc.perform(get("/api/admin/journal/discipline-grade-scales").with(TestJwts.admin()))
                .andExpect(jsonPath("$[0].discipline.id").value(fixture.stp.getId().toString()));

        // прибрати типову шкалу дисципліни: журнал з оцінками лишається на 12 балах
        mvc.perform(put(path, fixture.stp.getId()).with(TestJwts.admin()).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"gradeScale\":null,\"version\":0}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.gradeScale").doesNotExist())
                .andExpect(jsonPath("$.pinnedGradebooks").value(1));
        read(fixture.ownerJwt()).andExpect(jsonPath("$.scale.scale").value("TWELVE"))
                .andExpect(jsonPath("$.scale.source").value("GRADEBOOK"));
        mvc.perform(put(path, UUID.randomUUID()).with(TestJwts.admin()).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"gradeScale\":\"FIVE\"}"))
                .andExpect(status().isNotFound());
    }

    @Test
    void theSettingsRefuseAnIncompleteConversionTable() throws Exception {
        mvc.perform(put(SETTINGS).with(TestJwts.admin()).contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"defaultGradeScale":"FIVE","teachersSeeGroupJournals":false,"version":%d,
                                 "ratingConversion":{"twelve":[{"from":1,"to":6,"value":3}],"hundred":[]}}"""
                                .formatted(settingsVersion())))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("ratingConversion"))
                .andExpect(jsonPath("$.errors[0].message")
                        .value("Рядки 12-бальної шкали мають іти підряд від 1 до 12 без пропусків."))
                .andExpect(jsonPath("$.errors[1].message").value("Таблиця 100-бальної шкали порожня."));
        mvc.perform(put(SETTINGS).with(TestJwts.admin()).contentType(MediaType.APPLICATION_JSON).content("{}"))
                .andExpect(status().isBadRequest());
        assertThat(scales.ratingConversion()).isEqualTo(RatingConversion.DEFAULT);
    }

    /** Waits until a session of this database waits for a row lock (the cell batch behind the admin). */
    private void awaitLockWaiter() throws InterruptedException {
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(10);
        while (jdbc.queryForObject("""
                SELECT count(*) FROM pg_stat_activity
                WHERE datname = current_database() AND wait_event_type = 'Lock'""", Long.class) == 0) {
            assertThat(System.nanoTime()).as("the batch waits for the lock").isLessThan(deadline);
            Thread.sleep(20);
        }
    }

    private static void awaitLatch(CountDownLatch latch) {
        try {
            assertThat(latch.await(10, TimeUnit.SECONDS)).isTrue();
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException(interrupted);
        }
    }

    private long version() {
        return jdbc.queryForObject("SELECT version FROM gradebook WHERE id = ?", Long.class, fixture.gradebookId);
    }

    private long settingsVersion() {
        return jdbc.queryForObject("SELECT version FROM journal_setting", Long.class);
    }

    private ResultActions settings() throws Exception {
        return mvc.perform(get(SETTINGS).with(TestJwts.admin()));
    }

    private ResultActions saveSettings(String scale, long version) throws Exception {
        return mvc.perform(put(SETTINGS).with(TestJwts.admin()).contentType(MediaType.APPLICATION_JSON)
                .content("{\"defaultGradeScale\":\"%s\",\"teachersSeeGroupJournals\":true,\"version\":%d,"
                        .formatted(scale, version) + "\"ratingConversion\":" + CONVERSION + "}"));
    }

    private ResultActions read(JwtRequestPostProcessor jwt) throws Exception {
        return mvc.perform(get("/api/me/journal/gradebooks/{id}", fixture.gradebookId).with(jwt))
                .andExpect(status().isOk());
    }

    private ResultActions scale(JwtRequestPostProcessor jwt, String scale, long version, String reason)
            throws Exception {
        return mvc.perform(put("/api/me/journal/gradebooks/{id}/grade-scale", fixture.gradebookId).with(jwt)
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"gradeScale\":%s,\"version\":%d%s}".formatted(scale, version,
                        reason == null ? "" : ",\"reason\":\"" + reason + "\"")));
    }

    private ResultActions batch(JwtRequestPostProcessor jwt, int grade) throws Exception {
        return mvc.perform(post("/api/me/journal/gradebooks/{id}/entries/batch", fixture.gradebookId).with(jwt)
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"atomic\":false,\"source\":\"GRID\",\"ops\":[{\"opId\":\"%s\",\"columnId\":\"%s\","
                        .formatted(UUID.randomUUID(), pair.getId())
                        + "\"studentId\":\"%s\",\"grade\":%d}]}".formatted(student, grade)))
                .andExpect(status().isOk());
    }
}
