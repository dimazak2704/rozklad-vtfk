package ua.vtc.rozklad.core.timetable.internal.generation;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;
import static ua.vtc.rozklad.core.catalog.ApiTestSupport.id;

import java.time.Duration;
import java.time.Instant;
import java.util.UUID;
import java.util.function.Consumer;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.context.WebApplicationContext;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ObjectNode;
import ua.vtc.rozklad.contracts.GenerationStatus;
import ua.vtc.rozklad.core.catalog.ApiTestSupport;
import ua.vtc.rozklad.core.support.CoreIntegrationTest;
import ua.vtc.rozklad.core.support.TestClock;
import ua.vtc.rozklad.core.support.TestJwts;
import ua.vtc.rozklad.core.timetable.GenerationJob;
import ua.vtc.rozklad.core.timetable.GenerationJobRepository;

/**
 * Two semesters generate at once, but the scheduler has one solver: the second job waits in its queue without any
 * news. The watchdog gives it its own time only from the moment the solver is free, and still fails it when the
 * scheduler is dead. The minutes in the tests are counted from the start of the first job.
 */
@CoreIntegrationTest
class GenerationWatchdogIT {

    private static final Instant START = Instant.parse("2026-11-15T08:00:00Z");
    private static final JsonMapper JSON = JsonMapper.builder().build();

    @Autowired
    private WebApplicationContext context;

    @Autowired
    private JdbcTemplate jdbc;

    @Autowired
    private TransactionTemplate transaction;

    @Autowired
    private TestClock clock;

    @Autowired
    private GenerationJobRepository jobs;

    @Autowired
    private GenerationWatchdog watchdog;

    private UUID longRun;
    private UUID waiting;

    @BeforeEach
    void aLongRunAndAShortJobBehindIt() throws Exception {
        MockMvc mvc = ApiTestSupport.mockMvc(context);
        at(0);
        longRun = start(semester(mvc, 1, "2026-09-01", "2026-12-30"), null);
        at(1);
        waiting = start(semester(mvc, 2, "2027-01-19", "2027-06-30"), 60);
    }

    @AfterEach
    void cleanUp() {
        clock.reset();
        ApiTestSupport.cleanDatabase(jdbc);
    }

    @Test
    void aJobBehindALongRunIsNotFailedWhileTheSolverWorks() {
        at(20);
        change(longRun, this::progress);
        at(28);
        watchdog.failStaleJobs();
        assertThat(statusOf(longRun)).isEqualTo(GenerationStatus.RUNNING);
        assertThat(statusOf(waiting)).as("the only solver is busy: its 1 min limit has not begun")
                .isEqualTo(GenerationStatus.QUEUED);

        change(longRun, job -> job.finish(GenerationStatus.SOLVED, clock.instant(), null));
        at(38);
        watchdog.failStaleJobs();
        assertThat(statusOf(waiting)).as("10 of its 11 minutes after the solver became free")
                .isEqualTo(GenerationStatus.QUEUED);
    }

    /** The scheduler reports only complete timetables, so a long run may have sent nothing yet. */
    @Test
    void aJobWaitsForAnOlderOneThatHasNoCompleteTimetableYet() {
        at(39);
        watchdog.failStaleJobs();

        assertThat(statusOf(longRun)).as("the safety cap (30 min) plus the grace").isEqualTo(GenerationStatus.QUEUED);
        assertThat(statusOf(waiting)).isEqualTo(GenerationStatus.QUEUED);
    }

    @Test
    void aSchedulerThatDiesAfterTheFirstRunIsStillNoticed() {
        at(20);
        change(longRun, this::progress);
        change(longRun, job -> job.finish(GenerationStatus.SOLVED, clock.instant(), null));

        at(32);
        watchdog.failStaleJobs();

        assertThat(statusOf(waiting)).isEqualTo(GenerationStatus.FAILED);
        assertThat(jobs.findById(waiting).orElseThrow().getError()).isEqualTo(GenerationWatchdog.TIMEOUT_REASON);
    }

    @Test
    void aDeadSchedulerFailsTheRunningJobAndThenTheWaitingOne() {
        at(2);
        change(longRun, this::progress);

        at(13);
        watchdog.failStaleJobs();
        assertThat(statusOf(longRun)).as("10 min without progress").isEqualTo(GenerationStatus.FAILED);
        assertThat(statusOf(waiting)).as("told to stop the first job, the scheduler may still take this one")
                .isEqualTo(GenerationStatus.QUEUED);

        at(25);
        watchdog.failStaleJobs();
        assertThat(statusOf(waiting)).isEqualTo(GenerationStatus.FAILED);
    }

    /** A later job does not hold an older one back, unless the solver took it first. */
    @Test
    void anOlderJobIsNotKeptAliveByANewerQueuedOne() {
        change(longRun, job -> job.finish(GenerationStatus.CANCELLED, clock.instant(), null));
        at(5);
        UUID newer = start(semesterOf(longRun), null);

        at(13);
        watchdog.failStaleJobs();

        assertThat(statusOf(waiting)).isEqualTo(GenerationStatus.FAILED);
        assertThat(statusOf(newer)).isEqualTo(GenerationStatus.QUEUED);
    }

    /** The stand's clock can be moved back (ROZKLAD_STAND_TIME): jobs of its earlier run then end «in the future». */
    @Test
    void aJobThatEndedLaterThanNowDoesNotHideADeadScheduler() {
        change(waiting, job -> job.finish(GenerationStatus.CANCELLED, clock.instant(), null));
        at(30 * 24 * 60);
        change(longRun, job -> job.finish(GenerationStatus.SOLVED, clock.instant(), null));
        at(-60);
        UUID next = start(semesterOf(waiting), 60);

        at(-48);
        watchdog.failStaleJobs();

        assertThat(statusOf(next)).isEqualTo(GenerationStatus.FAILED);
    }

    @Test
    void aJobLeftRunningLaterThanNowDoesNotHideADeadScheduler() {
        change(waiting, job -> job.finish(GenerationStatus.CANCELLED, clock.instant(), null));
        at(30 * 24 * 60);
        change(longRun, this::progress);
        at(-60);
        UUID next = start(semesterOf(waiting), 60);

        at(-48);
        watchdog.failStaleJobs();

        assertThat(statusOf(next)).isEqualTo(GenerationStatus.FAILED);
    }

    private void at(int minutes) {
        clock.stopAt(START.plus(Duration.ofMinutes(minutes)));
    }

    private void progress(GenerationJob job) {
        job.recordProgress(clock.instant(), JSON.createArrayNode(), "0hard/-10soft");
    }

    private UUID start(UUID semesterId, Integer timeLimitSeconds) {
        ObjectNode params = JSON.createObjectNode();
        if (timeLimitSeconds != null) {
            params.put("timeLimitSeconds", timeLimitSeconds);
        }
        return jobs.save(new GenerationJob(semesterId, params, "admin")).getId();
    }

    private void change(UUID jobId, Consumer<GenerationJob> edit) {
        transaction.executeWithoutResult(status -> edit.accept(jobs.findById(jobId).orElseThrow()));
    }

    private GenerationStatus statusOf(UUID jobId) {
        return jobs.findById(jobId).orElseThrow().getStatus();
    }

    private UUID semesterOf(UUID jobId) {
        return jobs.findById(jobId).orElseThrow().getSemesterId();
    }

    private static UUID semester(MockMvc mvc, int number, String startsOn, String endsOn) throws Exception {
        return id(mvc.perform(post("/api/admin/semesters").with(TestJwts.admin())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"academicYear\":\"2026/2027\",\"number\":%d,\"startsOn\":\"%s\",\"endsOn\":\"%s\"}"
                                .formatted(number, startsOn, endsOn)))
                .andExpect(status().isCreated()).andReturn());
    }
}
