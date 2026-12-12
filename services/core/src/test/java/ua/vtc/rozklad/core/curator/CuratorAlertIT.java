package ua.vtc.rozklad.core.curator;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import jakarta.persistence.EntityManager;
import java.sql.Timestamp;
import java.time.Duration;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.context.WebApplicationContext;
import ua.vtc.rozklad.core.catalog.ApiTestSupport;
import ua.vtc.rozklad.core.catalog.StudentGroup;
import ua.vtc.rozklad.core.catalog.Teacher;
import ua.vtc.rozklad.core.curator.internal.AlertEvaluator;
import ua.vtc.rozklad.core.curator.internal.CuratorDigestService;
import ua.vtc.rozklad.core.curator.internal.CuratorNotifyDtos.CuratorDigestsDto;
import ua.vtc.rozklad.core.curator.internal.CuratorNotifyDtos.GroupDigestDto;
import ua.vtc.rozklad.core.journal.JournalChangeSource;
import ua.vtc.rozklad.core.journal.JournalEntriesChanged;
import ua.vtc.rozklad.core.shared.domain.Ids;
import ua.vtc.rozklad.core.support.CoreIntegrationTest;
import ua.vtc.rozklad.core.support.StatementCounter;
import ua.vtc.rozklad.core.support.TestClock;
import ua.vtc.rozklad.core.support.TestJwts;

/**
 * The curator's threshold alerts and daily summaries (lane 3-3a) on PostgreSQL: a crossing is raised once (also
 * after a committed journal change), a new excuse withdraws an undelivered alert, delivery is acknowledged
 * idempotently, only curators who can sign in are served, and the summaries of the whole college cost a fixed
 * number of statements. Students get generated names only.
 */
@CoreIntegrationTest
class CuratorAlertIT {

    /** Curated groups with alerts, the date's cells, the hours of a pair, the excuses, the names (3-3a: ≤ 5). */
    private static final long DIGESTS_BUDGET = 5;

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
    private AlertEvaluator evaluator;
    @Autowired
    private CuratorDigestService digests;
    @Autowired
    private ApplicationEventPublisher events;

    private MockMvc mvc;
    private CuratorFixture fixture;

    @BeforeEach
    void group() {
        clock.stopAt(CuratorFixture.NOW);
        mvc = ApiTestSupport.mockMvc(context);
        fixture = new CuratorFixture(transaction, entityManager, jdbc).create();
    }

    @AfterEach
    void cleanUp() {
        clock.reset();
        fixture.cleanUp();
    }

    @Test
    void aCrossingIsRaisedOnceAndAcknowledgedIdempotently() throws Exception {
        UUID student = fixture.students(fixture.group, 2).getFirst();
        absences(student, 9, LocalDate.of(2026, 10, 1));   // 18 hours
        assertThat(evaluator.evaluateGroup(fixture.group.getId(), List.of()).raised()).isZero();

        fixture.absent(fixture.stpBook, student, CuratorFixture.TODAY, 2);   // +2 = 20: the first threshold
        assertThat(evaluator.evaluateGroup(fixture.group.getId(), List.of()).raised()).isEqualTo(1);
        assertThat(evaluator.evaluateGroup(fixture.group.getId(), List.of()).raised()).isZero();

        String alertId = mvc.perform(get("/api/internal/notify/curator/digests").param("date", "2026-11-20")
                        .param("alertsOnly", "true").with(TestJwts.service()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.groups.length()").value(1))
                .andExpect(jsonPath("$.groups[0].group.code").value("4КІ1"))
                .andExpect(jsonPath("$.groups[0].curator.accountId").value(TestJwts.KRENTSIN_ID.toString()))
                .andExpect(jsonPath("$.groups[0].absences.students").value(0))
                .andExpect(jsonPath("$.groups[0].alerts[0].level").value("WARN"))
                .andExpect(jsonPath("$.groups[0].alerts[0].threshold").value(20))
                .andExpect(jsonPath("$.groups[0].alerts[0].measuredHours").value(20))
                .andExpect(jsonPath("$.groups[0].alerts[0].student.shortName").isNotEmpty())
                .andReturn().getResponse().getContentAsString().replaceAll(".*\"alerts\":\\[\\{\"id\":\"([^\"]+)\".*",
                        "$1");

        for (int expected : new int[]{1, 0}) {
            mvc.perform(post("/api/internal/notify/curator/alerts/ack").with(TestJwts.service())
                            .contentType(MediaType.APPLICATION_JSON).content("{\"ids\":[\"" + alertId + "\"]}"))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.acked").value(expected));
        }
        assertThat(digests.digests(CuratorFixture.TODAY, true).groups()).isEmpty();

        // the second threshold is news; the first is never told again
        absences(student, 10, LocalDate.of(2026, 11, 2));   // 40 hours
        assertThat(evaluator.evaluateGroup(fixture.group.getId(), List.of()).raised()).isEqualTo(1);
        assertThat(digests.digests(CuratorFixture.TODAY, true).groups().getFirst().alerts())
                .singleElement().satisfies(alert -> assertThat(alert.level()).isEqualTo(AbsenceLevel.CRITICAL));
    }

    @Test
    void aCommittedJournalChangeRaisesTheAlert() {
        UUID student = fixture.students(fixture.group, 1).getFirst();
        absences(student, 10, LocalDate.of(2026, 10, 1));   // 20 hours
        transaction.executeWithoutResult(status -> events.publishEvent(new JournalEntriesChanged(fixture.stpBook,
                fixture.group.getId(), 1, List.of(), List.of(student), JournalChangeSource.GRID,
                CuratorFixture.NOW)));

        long deadline = System.nanoTime() + Duration.ofSeconds(15).toNanos();
        while (pendingAlerts() == 0 && System.nanoTime() < deadline) {
            sleep();
        }
        assertThat(pendingAlerts()).isEqualTo(1);
    }

    @Test
    void anExcuseWithdrawsTheUndeliveredAlert() {
        UUID student = fixture.students(fixture.group, 1).getFirst();
        absences(student, 10, LocalDate.of(2026, 10, 1));   // 20 hours from 01.10 to 14.10
        evaluator.evaluateGroup(fixture.group.getId(), List.of());
        assertThat(pendingAlerts()).isEqualTo(1);

        Timestamp now = Timestamp.from(CuratorFixture.NOW);
        jdbc.update("""
                INSERT INTO curator_excuse (id, student_id, group_id, date_from, date_to, reason, created_by,
                                            updated_by, created_at, updated_at, version)
                VALUES (?, ?, ?, ?, ?, 'MEDICAL', 'Кренцін М.Д.', 'Кренцін М.Д.', ?, ?, 0)""", Ids.newId(), student,
                fixture.group.getId(), LocalDate.of(2026, 10, 1), LocalDate.of(2026, 10, 1), now, now);

        assertThat(evaluator.evaluateAll().withdrawn()).isEqualTo(1);
        assertThat(pendingAlerts()).isZero();
    }

    @Test
    void aJumpOverBothThresholdsTellsTheHigherOnly() {
        UUID student = fixture.students(fixture.group, 1).getFirst();
        absences(student, 21, LocalDate.of(2026, 10, 1));   // 42 hours at once
        AlertEvaluator.Result result = evaluator.evaluateGroup(fixture.group.getId(), List.of());
        assertThat(result.raised()).isEqualTo(1);
        assertThat(result.suppressed()).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT level FROM curator_alert WHERE acked_at IS NULL", String.class))
                .isEqualTo("CRITICAL");
    }

    @Test
    void aGroupWithoutACuratorWhoCanSignInGetsNothing() {
        StudentGroup orphan = fixture.schedule.group("4КІ3", 4);
        Teacher noAccount = fixture.schedule.teacher("Безакаунтна Н.Н.", "Безакаунтна", null, null);
        jdbc.update("UPDATE student_group SET curator_teacher_id = ? WHERE id = ?", noAccount.getId(),
                orphan.getId());
        UUID book = fixture.gradebook(orphan, fixture.stp);
        UUID student = fixture.students(orphan, 1).getFirst();
        for (int i = 0; i < 12; i++) {
            fixture.absent(book, student, LocalDate.of(2026, 10, 1).plusDays(i * 7L), 1);
        }
        assertThat(evaluator.evaluateGroup(orphan.getId(), List.of()).raised()).isZero();
        assertThat(evaluator.evaluateAll().raised()).isZero();
        fixture.absent(book, student, CuratorFixture.TODAY, 1);
        assertThat(digests.digests(CuratorFixture.TODAY, false).groups()).isEmpty();
    }

    @Test
    void theDailySummaryCountsTheDaysAbsencesExcusesAndUnsatisfactoryGrades() {
        List<UUID> students = fixture.students(fixture.group, 3);
        fixture.absent(fixture.stpBook, students.get(0), CuratorFixture.TODAY, 1);
        fixture.absent(fixture.stpBook, students.get(0), CuratorFixture.TODAY, 2);
        fixture.absent(fixture.ndksBook, students.get(1), CuratorFixture.TODAY, 3);
        fixture.absent(fixture.stpBook, students.get(2), CuratorFixture.TODAY.minusDays(1), 1);   // another day
        Timestamp now = Timestamp.from(CuratorFixture.NOW);
        jdbc.update("""
                INSERT INTO curator_excuse (id, student_id, group_id, date_from, date_to, reason, created_by,
                                            updated_by, created_at, updated_at, version)
                VALUES (?, ?, ?, ?, ?, 'MEDICAL', 'Кренцін М.Д.', 'Кренцін М.Д.', ?, ?, 0)""", Ids.newId(),
                students.get(1), fixture.group.getId(), CuratorFixture.TODAY, CuratorFixture.TODAY, now, now);
        UUID column = fixture.lesson(fixture.ndksBook, CuratorFixture.TODAY, 4);
        fixture.cell(column, students.get(2), 2, null);
        fixture.cell(column, students.get(0), 5, null);

        CuratorDigestsDto body = digests.digests(CuratorFixture.TODAY, false);
        GroupDigestDto group = body.groups().getFirst();
        assertThat(body.groups()).hasSize(1);
        assertThat(group.absences().students()).isEqualTo(2);
        assertThat(group.absences().hours()).isEqualTo(6);
        assertThat(group.absences().unexcusedHours()).isEqualTo(4);
        assertThat(group.absences().rows().getFirst().student().id()).isEqualTo(students.get(0));
        assertThat(group.absences().rows().getFirst().pairs()).isEqualTo(2);
        assertThat(group.grades().count()).isEqualTo(2);
        assertThat(group.grades().unsatisfactory()).isEqualTo(1);
        assertThat(group.grades().rows()).singleElement()
                .satisfies(row -> assertThat(row.student().id()).isEqualTo(students.get(2)));
        assertThat(group.alerts()).isEmpty();
        assertThat(digests.digests(CuratorFixture.TODAY.minusDays(2), false).groups()).isEmpty();
    }

    @Test
    void theSummariesOfManyGroupsCostAFixedNumberOfStatements() {
        for (int g = 0; g < 6; g++) {
            StudentGroup group = fixture.schedule.group("3КІ" + (g + 1), 3);
            Teacher curator = fixture.schedule.teacher("Куратор" + g + " К.К.", "Куратор" + g, UUID.randomUUID(),
                    null);
            jdbc.update("UPDATE student_group SET curator_teacher_id = ? WHERE id = ?", curator.getId(),
                    group.getId());
            UUID book = fixture.gradebook(group, fixture.stp);
            List<UUID> students = fixture.students(group, 4);
            for (UUID student : students) {
                fixture.absent(book, student, CuratorFixture.TODAY, 1);
                for (int i = 0; i < 10; i++) {
                    fixture.absent(book, student, LocalDate.of(2026, 10, 1).plusDays(i), 2);
                }
            }
            fixture.cell(fixture.lesson(book, CuratorFixture.TODAY, 3), students.getFirst(), 2, null);
        }
        evaluator.evaluateAll();

        long statements = StatementCounter.count(() -> digests.digests(CuratorFixture.TODAY, false));
        CuratorDigestsDto body = digests.digests(CuratorFixture.TODAY, false);

        assertThat(body.groups()).hasSize(6);
        assertThat(body.groups()).allSatisfy(group -> {
            assertThat(group.alerts()).hasSize(4);
            assertThat(group.absences().students()).isEqualTo(4);
            assertThat(group.grades().unsatisfactory()).isEqualTo(1);
        });
        assertThat(statements).isLessThanOrEqualTo(DIGESTS_BUDGET);
        assertThat(StatementCounter.count(() -> digests.digests(CuratorFixture.TODAY, true)))
                .isLessThanOrEqualTo(2);
    }

    private long pendingAlerts() {
        return jdbc.queryForObject("SELECT count(*) FROM curator_alert WHERE acked_at IS NULL", Long.class);
    }

    private void absences(UUID student, int count, LocalDate from) {
        LocalDate day = from;
        for (int i = 0; i < count; i++) {
            while (day.getDayOfWeek().getValue() > 5) {
                day = day.plusDays(1);
            }
            fixture.absent(fixture.stpBook, student, day, 1);
            day = day.plusDays(1);
        }
    }

    private static void sleep() {
        try {
            Thread.sleep(100);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new AssertionError(e);
        }
    }
}
