package ua.vtc.rozklad.core.substitution;

import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;

import jakarta.persistence.EntityManager;
import java.time.Duration;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.support.TransactionTemplate;
import ua.vtc.rozklad.contracts.AbsenceReasonCategory;
import ua.vtc.rozklad.contracts.AbsenceSource;
import ua.vtc.rozklad.contracts.ChangeKind;
import ua.vtc.rozklad.contracts.ChangeStatus;
import ua.vtc.rozklad.core.calendar.Semester;
import ua.vtc.rozklad.core.catalog.Discipline;
import ua.vtc.rozklad.core.catalog.Room;
import ua.vtc.rozklad.core.catalog.StudentGroup;
import ua.vtc.rozklad.core.catalog.Teacher;
import ua.vtc.rozklad.core.shared.domain.ReasonCode;
import ua.vtc.rozklad.core.shared.error.BusinessRuleException;
import ua.vtc.rozklad.core.shared.time.TimeConfig;
import ua.vtc.rozklad.core.substitution.fixture.Parallel;
import ua.vtc.rozklad.core.substitution.fixture.ScheduleFixture;
import ua.vtc.rozklad.core.substitution.internal.absence.AbsenceDto;
import ua.vtc.rozklad.core.substitution.internal.absence.AbsenceRequests.AbsenceData;
import ua.vtc.rozklad.core.substitution.internal.absence.AbsenceService;
import ua.vtc.rozklad.core.substitution.internal.change.ChangeCommands;
import ua.vtc.rozklad.core.substitution.internal.change.ChangeDto;
import ua.vtc.rozklad.core.substitution.internal.change.CreateChangeRequest;
import ua.vtc.rozklad.core.support.CoreIntegrationTest;
import ua.vtc.rozklad.core.support.TestClock;
import ua.vtc.rozklad.core.timetable.Lesson;
import ua.vtc.rozklad.core.timetable.LessonRepository;

/**
 * A decision made while its absence is being cancelled or shortened, in real transactions: whoever comes second waits
 * and sees what the first one did, so no open change outlives its absence. The locks go in one order (the row of the
 * absence, then the date, then the lessons), so nobody deadlocks.
 */
@CoreIntegrationTest
class AbsenceDecisionRaceIT {

    private static final LocalDate MONDAY = LocalDate.of(2026, 10, 19);
    private static final LocalDate TUESDAY = MONDAY.plusDays(1);
    private static final Duration WAIT = Duration.ofSeconds(15);

    @Autowired
    private ChangeCommands commands;

    @Autowired
    private AbsenceService absences;

    @Autowired
    private ChangeRepository changes;

    @Autowired
    private LessonRepository lessons;

    @Autowired
    private TransactionTemplate transaction;

    @Autowired
    private EntityManager entityManager;

    @Autowired
    private JdbcTemplate jdbc;

    @Autowired
    private TestClock clock;

    private final ExecutorService others = Executors.newCachedThreadPool();
    private ScheduleFixture fixture;
    private Semester semester;
    private StudentGroup group;
    private Discipline stp;
    private Room room;
    private Teacher krentsin;
    private Teacher nepyivoda;
    private Lesson second;
    private Lesson third;

    @BeforeEach
    void schedule() {
        clock.stopAt(LocalDate.of(2026, 10, 16).atTime(10, 0).atZone(TimeConfig.KYIV).toInstant());
        fixture = new ScheduleFixture(transaction, entityManager, jdbc);
        semester = fixture.semester();
        group = fixture.group("4КІ1", 4);
        stp = fixture.discipline("СТП", "Сучасні технології проєктування");
        room = fixture.room("6");
        krentsin = fixture.teacher("Кренцін М.Д.", "Кренцін");
        nepyivoda = fixture.teacher("Непийвода М.В.", "Непийвода");
        second = fixture.lesson(semester, MONDAY, 2, group, 0, stp, krentsin, room);
        third = fixture.lesson(semester, MONDAY, 3, group, 0, stp, krentsin, room);
    }

    @AfterEach
    void cleanUp() {
        others.shutdownNow();
        clock.reset();
        fixture.cleanUp();
    }

    @Test
    void cancellingAnAbsenceCancelsADecisionThatWasBeingMade() throws Exception {
        AbsenceDto absence = absent(krentsin, MONDAY, MONDAY, null);

        Object cancelled = whileOpen(() -> commands.create(replace(second, absence.id()), "admin"),
                () -> cancel(absence));

        assertThat(cancelled).isEqualTo("cancelled");
        assertThat(absences.get(absence.id()).status()).isEqualTo(AbsenceStatus.CANCELLED);
        assertThat(changes.findAll()).extracting(Change::getStatus).containsExactly(ChangeStatus.CANCELLED);
    }

    @Test
    void aDecisionForAnAbsenceThatWasBeingCancelledIsRefused() throws Exception {
        AbsenceDto absence = absent(krentsin, MONDAY, MONDAY, null);

        Object created = whileOpen(() -> cancel(absence),
                () -> commands.create(replace(second, absence.id()), "admin"));

        assertRefused(created, "ABSENCE_CANCELLED");
        assertThat(changes.count()).isZero();
    }

    @Test
    void shorteningAnAbsenceCancelsADecisionThatWasBeingMadeForADroppedPair() throws Exception {
        AbsenceDto absence = absent(krentsin, MONDAY, MONDAY, List.of(2, 3));

        Object shortened = whileOpen(() -> commands.createAll(List.of(replace(second, absence.id()),
                replace(third, absence.id())), "admin"), () -> shortenToSecondPair(absence));

        assertThat(shortened).isInstanceOf(AbsenceDto.class);
        assertThat(changes.findAll()).filteredOn(Change::isOpen).extracting(Change::getPairFrom).containsExactly(2);
    }

    @Test
    void aDecisionForAPairThatWasBeingDroppedFromTheAbsenceIsRefused() throws Exception {
        AbsenceDto absence = absent(krentsin, MONDAY, MONDAY, List.of(2, 3));

        Object created = whileOpen(() -> shortenToSecondPair(absence),
                () -> commands.create(replace(third, absence.id()), "admin"));

        assertRefused(created, "ABSENCE_MISMATCH");
        assertThat(changes.count()).isZero();
    }

    /** The dispatcher and the teacher cancel the same absence: the later one finds it cancelled, no 409 stale-data. */
    @Test
    void aSecondCancellationAtTheSameMomentChangesNothing() throws Exception {
        AbsenceDto absence = absent(krentsin, MONDAY, MONDAY, null);
        commands.create(replace(second, absence.id()), "admin");

        Object again = whileOpen(() -> cancel(absence), () -> {
            absences.cancelOwn(absence.id(), krentsin.getId(), "krentsin");
            return "cancelled";
        });

        assertThat(again).isEqualTo("cancelled");
        assertThat(absences.get(absence.id()).version()).isEqualTo(absence.version() + 1);
        assertThat(changes.findAll()).extracting(Change::getStatus).containsExactly(ChangeStatus.CANCELLED);
    }

    /**
     * The dispatcher has the date and waits for the lessons when the absence, which already has a change on that date,
     * is cancelled: were the absence locked after the date, each would hold what the other one waits for.
     */
    @Test
    void aDecisionHoldsItsAbsenceBeforeTheDate() throws Exception {
        AbsenceDto absence = absent(krentsin, MONDAY, MONDAY, null);
        commands.create(replace(second, absence.id()), "admin");
        List<Future<Object>> waiting = new ArrayList<>();

        transaction.executeWithoutResult(status -> {
            lessons.lockGroupDay(group.getId(), MONDAY);
            waiting.add(start(() -> commands.create(replace(third, absence.id()), "admin")));
            awaitBlocked(waiting);
            waiting.add(start(() -> cancel(absence)));
            awaitBlocked(waiting);
        });

        assertThat(resultOf(waiting.getFirst())).isInstanceOf(ChangeDto.class);
        assertThat(resultOf(waiting.getLast())).isEqualTo("cancelled");
        assertThat(changes.findAll()).hasSize(2).noneMatch(Change::isOpen);
    }

    /** Batches over two absences in opposite orders against the cancellation of both. */
    @Test
    void batchesAndCancellationsOfSeveralAbsencesDoNotDeadlock() throws Exception {
        Teacher stets = fixture.teacher("Стець О.В.", "Стець");
        Lesson tuesday = fixture.lesson(semester, TUESDAY, 2, group, 0, stp, stets, room);
        Lesson tuesdayLater = fixture.lesson(semester, TUESDAY, 3, group, 0, stp, stets, room);
        for (int round = 0; round < 5; round++) {
            AbsenceDto first = absent(krentsin, MONDAY, MONDAY, null);
            AbsenceDto other = absent(stets, TUESDAY, TUESDAY, null);

            List<Object> results = Parallel.run(
                    () -> commands.createAll(List.of(replace(second, first.id()), replace(tuesday, other.id())), "admin"),
                    () -> commands.createAll(List.of(replace(tuesdayLater, other.id()), replace(third, first.id())),
                            "admin"),
                    () -> cancel(first),
                    () -> cancel(other));

            assertThat(results).as("round %d", round).allSatisfy(result -> {
                if (result instanceof RuntimeException) {
                    assertRefused(result, "ABSENCE_CANCELLED");
                }
            });
            assertThat(changes.findAll()).as("round %d", round).noneMatch(Change::isOpen);
        }
    }

    /** Runs {@code second} while the transaction of {@code first} is open; returns what it returned or threw. */
    private Object whileOpen(Callable<?> first, Callable<?> second) throws Exception {
        List<Future<Object>> waiting = new ArrayList<>();
        transaction.executeWithoutResult(status -> {
            try {
                first.call();
            } catch (Exception failure) {
                throw new IllegalStateException(failure);
            }
            waiting.add(start(second));
            awaitBlocked(waiting);
        });
        return resultOf(waiting.getFirst());
    }

    private Future<Object> start(Callable<?> task) {
        return others.submit(task::call);
    }

    /** Until every started task waits for a lock (or has finished without waiting). */
    private void awaitBlocked(List<Future<Object>> tasks) {
        await().atMost(WAIT).until(() -> {
            long running = tasks.stream().filter(task -> !task.isDone()).count();
            return jdbc.queryForObject("SELECT count(DISTINCT pid) FROM pg_locks WHERE NOT granted", Long.class)
                    >= running;
        });
    }

    private static Object resultOf(Future<Object> task) throws Exception {
        try {
            return task.get(WAIT.toSeconds(), TimeUnit.SECONDS);
        } catch (ExecutionException failure) {
            return failure.getCause();
        }
    }

    private static void assertRefused(Object result, String code) {
        assertThat(result).isInstanceOfSatisfying(BusinessRuleException.class,
                error -> assertThat(error.getCode()).isEqualTo(code));
    }

    private AbsenceDto absent(Teacher teacher, LocalDate from, LocalDate to, List<Integer> pairs) {
        return absences.report(teacher.getId(), new AbsenceData(from, to, pairs, AbsenceReasonCategory.OTHER, null),
                AbsenceSource.ADMIN, "admin");
    }

    private String cancel(AbsenceDto absence) {
        absences.cancel(absence.id(), "admin");
        return "cancelled";
    }

    private AbsenceDto shortenToSecondPair(AbsenceDto absence) {
        return absences.update(absence.id(), krentsin.getId(), new AbsenceData(MONDAY, MONDAY, List.of(2),
                AbsenceReasonCategory.OTHER, null), absence.version(), "admin");
    }

    private CreateChangeRequest replace(Lesson lesson, UUID absenceId) {
        return new CreateChangeRequest(ChangeKind.REPLACE_TEACHER, lesson.getDate(), lesson.getPairNumber(), null,
                group.getId(), null, lesson.getId(), null, nepyivoda.getId(), null, null, ReasonCode.ABSENT, null,
                absenceId);
    }
}
