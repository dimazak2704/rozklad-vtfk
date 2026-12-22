package ua.vtc.rozklad.core.substitution;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.hamcrest.Matchers.containsString;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import jakarta.persistence.EntityManager;
import java.time.DayOfWeek;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.temporal.ChronoUnit;
import java.time.temporal.TemporalAdjusters;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.amqp.core.AmqpAdmin;
import org.springframework.amqp.rabbit.core.RabbitTemplate;
import org.hibernate.StaleStateException;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.dao.OptimisticLockingFailureException;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.orm.ObjectOptimisticLockingFailureException;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.context.WebApplicationContext;
import ua.vtc.rozklad.contracts.AbsenceReasonCategory;
import ua.vtc.rozklad.contracts.AbsenceSource;
import ua.vtc.rozklad.contracts.ChangeKind;
import ua.vtc.rozklad.contracts.ChangeStatus;
import ua.vtc.rozklad.contracts.ConfirmationDecision;
import ua.vtc.rozklad.contracts.events.AbsenceCancelled;
import ua.vtc.rozklad.contracts.events.RozkladEvents;
import ua.vtc.rozklad.contracts.events.SubstitutionConfirmationRequested;
import ua.vtc.rozklad.contracts.events.SubstitutionStatusChanged;
import ua.vtc.rozklad.core.calendar.Semester;
import ua.vtc.rozklad.core.catalog.ApiTestSupport;
import ua.vtc.rozklad.core.catalog.Discipline;
import ua.vtc.rozklad.core.catalog.Room;
import ua.vtc.rozklad.core.catalog.StudentGroup;
import ua.vtc.rozklad.core.catalog.Teacher;
import ua.vtc.rozklad.core.settings.SystemSettings;
import ua.vtc.rozklad.core.shared.domain.ReasonCode;
import ua.vtc.rozklad.core.shared.error.BusinessRuleException;
import ua.vtc.rozklad.core.shared.error.ConflictDto;
import ua.vtc.rozklad.core.shared.error.ConflictException;
import ua.vtc.rozklad.core.shared.error.ConflictKind;
import ua.vtc.rozklad.core.shared.error.FieldErrorDto;
import ua.vtc.rozklad.core.shared.error.FieldValidationException;
import ua.vtc.rozklad.core.shared.security.CurrentUser;
import ua.vtc.rozklad.core.substitution.fixture.EventProbe;
import ua.vtc.rozklad.core.substitution.fixture.Parallel;
import ua.vtc.rozklad.core.substitution.fixture.ScheduleFixture;
import ua.vtc.rozklad.core.substitution.internal.absence.AbsenceDto;
import ua.vtc.rozklad.core.substitution.internal.absence.AbsenceRequests;
import ua.vtc.rozklad.core.substitution.internal.absence.AbsenceService;
import ua.vtc.rozklad.core.substitution.internal.absence.AffectedLessons;
import ua.vtc.rozklad.core.substitution.internal.change.ChangeCommands;
import ua.vtc.rozklad.core.substitution.internal.change.ChangeDto;
import ua.vtc.rozklad.core.substitution.internal.change.ChangeReplies;
import ua.vtc.rozklad.core.substitution.internal.change.ChangeStatusMachine;
import ua.vtc.rozklad.core.substitution.internal.change.ConfirmationReminders;
import ua.vtc.rozklad.core.substitution.internal.change.CreateChangeRequest;
import ua.vtc.rozklad.core.substitution.internal.change.UpdateChangeRequest;
import ua.vtc.rozklad.core.substitution.internal.options.LessonOptions;
import ua.vtc.rozklad.core.shared.time.TimeConfig;
import ua.vtc.rozklad.core.support.CoreIntegrationTest;
import ua.vtc.rozklad.core.support.TestClock;
import ua.vtc.rozklad.core.support.TestJwts;
import ua.vtc.rozklad.core.timetable.Lesson;

/**
 * Change lifecycle on real PostgreSQL and RabbitMQ (DOMAIN §7): approval rules, the teacher's
 * answer, ownership, illegal transitions, history, optimistic locking, events through the outbox
 * and the idempotent reminder.
 */
@CoreIntegrationTest
class ChangeLifecycleIT {

    private static final LocalDate MONDAY = LocalDate.of(2026, 10, 19);
    /** Friday before {@link #MONDAY}: the pairs of the tests are still ahead, so the teacher is asked. */
    private static final Instant FRIDAY_BEFORE = LocalDate.of(2026, 10, 16).atTime(10, 0)
            .atZone(TimeConfig.KYIV).toInstant();
    private static final Duration WAIT = Duration.ofSeconds(15);

    @Autowired
    private ChangeCommands commands;

    @Autowired
    private ChangeReplies replies;

    @Autowired
    private AbsenceService absences;

    @Autowired
    private ConfirmationReminders reminders;

    @Autowired
    private AffectedLessons affectedLessons;

    @Autowired
    private LessonOptions lessonOptions;

    @Autowired
    private ChangeRepository changes;

    @Autowired
    private SubstitutionOverview overview;

    @Autowired
    private TransactionTemplate transaction;

    @Autowired
    private EntityManager entityManager;

    @Autowired
    private JdbcTemplate jdbc;

    @Autowired
    private AmqpAdmin amqpAdmin;

    @Autowired
    private RabbitTemplate rabbitTemplate;

    @Autowired
    private TestClock clock;

    @Autowired
    private WebApplicationContext context;

    private ScheduleFixture fixture;
    private Semester semester;
    private StudentGroup group;
    private Teacher krentsin;
    private Teacher nepyivoda;
    private Discipline stp;
    private Room room;
    private Lesson lesson;

    @BeforeEach
    void schedule() {
        clock.stopAt(FRIDAY_BEFORE);
        fixture = new ScheduleFixture(transaction, entityManager, jdbc);
        semester = fixture.semester();
        group = fixture.group("4КІ1", 4);
        krentsin = fixture.teacher("Кренцін М.Д.", "Кренцін", TestJwts.KRENTSIN_ID, null);
        nepyivoda = fixture.teacher("Непийвода М.В.", "Непийвода", TestJwts.NEPYIVODA_ID, null);
        stp = fixture.discipline("СТП", "Сучасні технології проєктування");
        room = fixture.room("6");
        lesson = fixture.lesson(semester, MONDAY, 2, group, 0, stp, krentsin, room);
        // ці тести перевіряють режим CONFIRM; NOTIFY (типовий) — у NotifyApprovalIT
        fixture.setting("substitution.approvalMode", "CONFIRM");
    }

    @AfterEach
    void cleanUp() {
        clock.reset();
        fixture.cleanUp();
    }

    @Test
    void replacementWaitsForTheTeacherThenIsConfirmed() {
        EventProbe probe = EventProbe.listen(amqpAdmin, rabbitTemplate,
                RozkladEvents.SUBSTITUTION_CONFIRMATION_REQUESTED, RozkladEvents.SUBSTITUTION_STATUS_CHANGED);
        Instant before = clock.instant();

        ChangeDto created = commands.create(replaceTeacher(nepyivoda), "admin");

        assertThat(created.status()).isEqualTo(ChangeStatus.PENDING_CONFIRMATION);
        assertThat(created.approvalMode()).isEqualTo(ApprovalMode.CONFIRM);
        // термін — з налаштувань (substitution.confirmTimeoutMinutes, типово 120 хв, V1_802)
        Duration timeout = SystemSettings.DEFAULTS.confirmTimeout();
        assertThat(created.confirmDeadline()).isBetween(before.plus(timeout), clock.instant().plus(timeout));
        assertThat(created.history()).singleElement().satisfies(entry -> {
            assertThat(entry.from()).isNull();
            assertThat(entry.to()).isEqualTo(ChangeStatus.PENDING_CONFIRMATION);
            assertThat(entry.actor()).isEqualTo("admin");
        });
        assertThat(created.printedReason()).isEqualTo("Відп.");
        assertThat(probe.await(SubstitutionConfirmationRequested.class,
                event -> event.changeId().equals(created.id()), 1, WAIT)).singleElement().satisfies(event -> {
                    assertThat(event.teacherId()).isEqualTo(nepyivoda.getId());
                    assertThat(event.groupCode()).isEqualTo("4КІ1");
                    assertThat(event.pair()).isEqualTo(2);
                    assertThat(event.startsAt()).isEqualTo(LocalTime.of(9, 40));
                    assertThat(event.endsAt()).isEqualTo(LocalTime.of(10, 40));
                    assertThat(event.disciplineName()).isEqualTo("Сучасні технології проєктування");
                    assertThat(event.originalTeacherName()).isEqualTo("Кренцін М.Д.");
                    assertThat(event.roomName()).isEqualTo("6");
                    assertThat(event.deadline().truncatedTo(ChronoUnit.MILLIS))
                            .isEqualTo(created.confirmDeadline().truncatedTo(ChronoUnit.MILLIS));
                });

        ChangeDto confirmed = replies.replyAsUser(created.id(), user(nepyivoda), ConfirmationDecision.CONFIRM, null);

        assertThat(confirmed.status()).isEqualTo(ChangeStatus.CONFIRMED);
        assertThat(confirmed.respondedAt()).isNotNull();
        assertThat(confirmed.history()).extracting(ChangeDto.HistoryEntry::to)
                .containsExactly(ChangeStatus.PENDING_CONFIRMATION, ChangeStatus.CONFIRMED);
        assertThat(confirmed.history().getLast().actor()).isEqualTo("nepyivoda");
        assertThat(probe.await(SubstitutionStatusChanged.class, event -> event.changeId().equals(created.id())
                && event.status() == ChangeStatus.CONFIRMED, 1, WAIT)).hasSize(1);
    }

    @Test
    void onlyTheAssignedTeacherMayAnswer() {
        ChangeDto created = commands.create(replaceTeacher(nepyivoda), "admin");

        assertThatThrownBy(() -> replies.replyAsUser(created.id(), user(krentsin), ConfirmationDecision.CONFIRM, null))
                .isInstanceOf(AccessDeniedException.class);
        assertThatThrownBy(() -> replies.replyFromBot(created.id(), krentsin.getId(), ConfirmationDecision.DECLINE,
                null)).isInstanceOf(AccessDeniedException.class);
        assertThat(changes.findById(created.id()).orElseThrow().getStatus())
                .isEqualTo(ChangeStatus.PENDING_CONFIRMATION);
    }

    @Test
    void answerToAChangeThatNoLongerWaitsIsAConflict() {
        ChangeDto created = commands.create(replaceTeacher(nepyivoda), "admin");
        commands.cancel(created.id(), "admin");

        assertThatThrownBy(() -> replies.replyFromBot(created.id(), nepyivoda.getId(), ConfirmationDecision.CONFIRM,
                null)).isInstanceOf(ConflictException.class)
                .hasMessage("Цю заміну вже скасовано, пару вести не потрібно.");
    }

    /** «Не можу» on an old message after «Підтверджую»: the lesson stays his, and the refusal says so. */
    @Test
    void theOtherAnswerToAnAnsweredChangeSaysWhatBecameOfIt() {
        ChangeDto agreed = commands.create(replaceTeacher(nepyivoda), "admin");
        replies.replyAsUser(agreed.id(), user(nepyivoda), ConfirmationDecision.CONFIRM, null);

        assertThatThrownBy(() -> replies.replyFromBot(agreed.id(), nepyivoda.getId(), ConfirmationDecision.DECLINE,
                null)).isInstanceOf(ConflictException.class).hasMessage(
                "Заміну вже підтверджено. Якщо не можете провести цю пару, зверніться до диспетчера.");
        assertThat(changes.findById(agreed.id()).orElseThrow().getStatus()).isEqualTo(ChangeStatus.CONFIRMED);

        commands.cancel(agreed.id(), "admin");
        ChangeDto refused = commands.create(replaceTeacher(nepyivoda), "admin");
        replies.replyAsUser(refused.id(), user(nepyivoda), ConfirmationDecision.DECLINE, null);
        assertThatThrownBy(() -> replies.replyFromBot(refused.id(), nepyivoda.getId(), ConfirmationDecision.CONFIRM,
                null)).isInstanceOf(ConflictException.class)
                .hasMessage("Ви вже відмовилися від цієї заміни. Диспетчер обере інший варіант.");
    }

    @Test
    void illegalTransitionsAreRejectedAndCancellingIsIdempotent() {
        ChangeDto created = commands.create(replaceTeacher(nepyivoda), "admin");
        commands.confirm(created.id(), "admin");

        assertThatThrownBy(() -> commands.confirm(created.id(), "admin")).isInstanceOf(BusinessRuleException.class)
                .extracting(error -> ((BusinessRuleException) error).getCode())
                .isEqualTo(ChangeStatusMachine.ILLEGAL_TRANSITION);
        assertThatThrownBy(() -> commands.requestConfirmation(created.id(), "admin"))
                .isInstanceOf(BusinessRuleException.class);

        commands.cancel(created.id(), "admin");
        commands.cancel(created.id(), "admin");

        assertThat(changes.findById(created.id()).orElseThrow().getStatus()).isEqualTo(ChangeStatus.CANCELLED);
        long current = changes.findById(created.id()).orElseThrow().getVersion();
        assertThatThrownBy(() -> commands.update(created.id(),
                new UpdateChangeRequest(null, ReasonCode.ABSENT, null, current), "admin"))
                .isInstanceOfSatisfying(BusinessRuleException.class,
                        error -> assertThat(error.getCode()).isEqualTo("CHANGE_NOT_EDITABLE"));
        assertThatThrownBy(() -> commands.confirm(created.id(), "admin")).isInstanceOf(BusinessRuleException.class);
    }

    @Test
    void declinedChangeNeedsADecisionAndCanBeAskedAgain() {
        ChangeDto created = commands.create(replaceTeacher(nepyivoda), "admin");

        ChangeDto declined = replies.replyFromBot(created.id(), nepyivoda.getId(), ConfirmationDecision.DECLINE,
                "Маю пару в іншій групі");

        assertThat(declined.status()).isEqualTo(ChangeStatus.DECLINED);
        assertThat(declined.responseComment()).isEqualTo("Маю пару в іншій групі");
        assertThat(declined.history().getLast().actor()).isEqualTo("Непийвода М.В. (Telegram)");
        assertThat(overview.summarize(MONDAY).declined()).isEqualTo(1);
        assertThat(overview.summarize(MONDAY).declinedChanges()).singleElement()
                .satisfies(change -> assertThat(change.groupCode()).isEqualTo("4КІ1"));

        ChangeDto askedAgain = commands.requestConfirmation(created.id(), "admin");

        assertThat(askedAgain.status()).isEqualTo(ChangeStatus.PENDING_CONFIRMATION);
        assertThat(askedAgain.remindedAt()).isNull();
        assertThat(askedAgain.history()).extracting(ChangeDto.HistoryEntry::to).containsExactly(
                ChangeStatus.PENDING_CONFIRMATION, ChangeStatus.DECLINED, ChangeStatus.PENDING_CONFIRMATION);
        assertThat(overview.summarize(MONDAY).declined()).isZero();
    }

    @Test
    void deadlineIsNotLaterThanTheStartOfThePair() {
        // понеділок 08:30: за типовим строком (120 хв) відповідь чекали б до 10:30, а 2 пара починається о 09:40
        clock.stopAt(MONDAY.atTime(8, 30).atZone(TimeConfig.KYIV).toInstant());

        ChangeDto created = commands.create(replaceTeacher(nepyivoda), "admin");

        assertThat(created.status()).isEqualTo(ChangeStatus.PENDING_CONFIRMATION);
        assertThat(created.confirmDeadline()).isEqualTo(MONDAY.atTime(9, 40).atZone(TimeConfig.KYIV).toInstant());

        // пара вже йде (10:00): відповідь ще має сенс до її кінця, не довше
        commands.cancel(created.id(), "admin");
        clock.stopAt(MONDAY.atTime(10, 0).atZone(TimeConfig.KYIV).toInstant());
        ChangeDto during = commands.create(replaceTeacher(nepyivoda), "admin");
        assertThat(during.confirmDeadline()).isEqualTo(MONDAY.atTime(10, 40).atZone(TimeConfig.KYIV).toInstant());
    }

    @Test
    void pairThatIsAlreadyOverIsConfirmedAtOnceWithoutAskingTheTeacher() {
        EventProbe probe = EventProbe.listen(amqpAdmin, rabbitTemplate,
                RozkladEvents.SUBSTITUTION_CONFIRMATION_REQUESTED);
        // понеділок 12:00: 2 пара (09:40–10:40) уже минула — диспетчер вносить заміну для обліку
        clock.stopAt(MONDAY.atTime(12, 0).atZone(TimeConfig.KYIV).toInstant());

        ChangeDto created = commands.create(replaceTeacher(nepyivoda), "admin");

        assertThat(created.status()).isEqualTo(ChangeStatus.CONFIRMED);
        assertThat(created.approvalMode()).isEqualTo(ApprovalMode.AUTO);
        assertThat(created.confirmDeadline()).isNull();
        assertThat(created.history()).singleElement().extracting(ChangeDto.HistoryEntry::comment)
                .isEqualTo("Створено і підтверджено: пара вже минула, викладача не питали");
        assertThat(probe.await(SubstitutionConfirmationRequested.class,
                event -> event.changeId().equals(created.id()), 1, Duration.ofSeconds(2))).isEmpty();
    }

    @Test
    void endedPairIsNeitherAskedAgainNorReminded() {
        EventProbe probe = EventProbe.listen(amqpAdmin, rabbitTemplate,
                RozkladEvents.SUBSTITUTION_CONFIRMATION_REQUESTED);
        ChangeDto created = commands.create(replaceTeacher(nepyivoda), "admin");
        probe.await(SubstitutionConfirmationRequested.class, event -> event.changeId().equals(created.id()), 1, WAIT);

        // викладач не відповів, а пара вже минула: ні нагадування, ні нового запиту
        clock.stopAt(MONDAY.atTime(12, 0).atZone(TimeConfig.KYIV).toInstant());
        assertThat(reminders.remindOverdue()).isZero();
        assertThat(changes.findById(created.id()).orElseThrow().getRemindedAt()).isNull();
        assertThatThrownBy(() -> commands.requestConfirmation(created.id(), "admin"))
                .isInstanceOfSatisfying(BusinessRuleException.class,
                        error -> assertThat(error.getCode()).isEqualTo("CHANGE_LESSON_OVER"));
        // наступного дня — так само
        clock.stopAt(MONDAY.plusDays(1).atTime(9, 0).atZone(TimeConfig.KYIV).toInstant());
        assertThat(reminders.remindOverdue()).isZero();
        assertThat(probe.await(SubstitutionConfirmationRequested.class,
                event -> event.changeId().equals(created.id()), 1, Duration.ofSeconds(2))).isEmpty();
        // диспетчер підтверджує сам
        assertThat(commands.confirm(created.id(), "admin").status()).isEqualTo(ChangeStatus.CONFIRMED);
    }

    /** «Не можу» once the pair is over is refused (the lesson has taken place); «Добре» is still taken. */
    @Test
    void lateCannotIsRefusedOnceThePairIsOverButOkIsTaken() {
        ChangeDto created = commands.create(replaceTeacher(nepyivoda), "admin");

        // 2 пара 09:40–10:40: з її кінця відмовитися вже не можна
        clock.stopAt(MONDAY.atTime(10, 40).atZone(TimeConfig.KYIV).toInstant());
        assertThatThrownBy(() -> replies.replyAsUser(created.id(), user(nepyivoda), ConfirmationDecision.DECLINE,
                null)).isInstanceOfSatisfying(BusinessRuleException.class, error -> {
                    assertThat(error.getCode()).isEqualTo("CHANGE_LESSON_OVER");
                    assertThat(error.getMessage()).isEqualTo("Пара вже минула — відмовитися вже не можна.");
                });
        assertThat(changes.findById(created.id()).orElseThrow().getStatus())
                .isEqualTo(ChangeStatus.PENDING_CONFIRMATION);

        assertThat(replies.replyFromBot(created.id(), nepyivoda.getId(), ConfirmationDecision.CONFIRM, null)
                .status()).isEqualTo(ChangeStatus.CONFIRMED);
    }

    @Test
    void cannotWhileThePairIsGoingOnIsStillTaken() {
        ChangeDto created = commands.create(replaceTeacher(nepyivoda), "admin");
        clock.stopAt(MONDAY.atTime(10, 39).atZone(TimeConfig.KYIV).toInstant());

        assertThat(replies.replyFromBot(created.id(), nepyivoda.getId(), ConfirmationDecision.DECLINE, null)
                .status()).isEqualTo(ChangeStatus.DECLINED);
    }

    @Test
    void autoApprovalConfirmsAtOnce() {
        fixture.setting("substitution.approvalMode", "AUTO");

        ChangeDto created = commands.create(replaceTeacher(nepyivoda), "admin");

        assertThat(created.status()).isEqualTo(ChangeStatus.CONFIRMED);
        assertThat(created.approvalMode()).isEqualTo(ApprovalMode.AUTO);
        assertThat(created.confirmDeadline()).isNull();
    }

    @Test
    void cancellationNeedsNoTeacherAndIsConfirmedAtOnce() {
        ChangeDto cancel = commands.create(new CreateChangeRequest(ChangeKind.CANCEL, MONDAY, 2, null, group.getId(),
                null, lesson.getId(), null, null, null, null, ReasonCode.ABSENT, null, null), "admin");

        assertThat(cancel.status()).isEqualTo(ChangeStatus.CONFIRMED);
        assertThat(cancel.approvalMode()).isEqualTo(ApprovalMode.AUTO);
    }

    @Test
    void busyTeacherCannotBeAssigned() {
        StudentGroup other = fixture.group("4КІ2", 4);
        Lesson busy = fixture.lesson(semester, MONDAY, 2, other, 0, fixture.discipline("НДКС", "НДЕКСМ"), nepyivoda,
                fixture.room("110"));

        assertThatThrownBy(() -> commands.create(replaceTeacher(nepyivoda), "admin"))
                .isInstanceOfSatisfying(ConflictException.class, conflict -> assertThat(conflict.getConflicts())
                        .singleElement().satisfies(found -> {
                            assertThat(found.kind()).isEqualTo(ConflictKind.TEACHER);
                            assertThat(found.severity()).isEqualTo(ConflictDto.Severity.HARD);
                            assertThat(found.lessonIds()).containsExactly(busy.getId());
                            assertThat(found.message()).isEqualTo("Непийвода М.В. уже має 2 пару: група 4КІ2 (НДКС)");
                        }));
        assertThat(changes.count()).isZero();
    }

    @Test
    void absentTeacherCannotBeTheSubstitute() {
        absences.report(nepyivoda.getId(), new AbsenceRequests.AbsenceData(MONDAY, MONDAY, List.of(2),
                AbsenceReasonCategory.OTHER, null), AbsenceSource.ADMIN, "admin");

        assertThatThrownBy(() -> commands.create(replaceTeacher(nepyivoda), "admin"))
                .isInstanceOfSatisfying(ConflictException.class, conflict -> assertThat(conflict.getConflicts())
                        .singleElement().satisfies(found -> {
                            assertThat(found.kind()).isEqualTo(ConflictKind.UNAVAILABLE);
                            assertThat(found.severity()).isEqualTo(ConflictDto.Severity.HARD);
                            assertThat(found.message()).isEqualTo("Непийвода М.В. відсутній 19.10.2026 на 2 парі");
                        }));
        assertThat(changes.count()).isZero();
    }

    @Test
    void absenceAtAnotherPairDoesNotBlockTheSubstitute() {
        absences.report(nepyivoda.getId(), new AbsenceRequests.AbsenceData(MONDAY, MONDAY, List.of(5),
                AbsenceReasonCategory.OTHER, null), AbsenceSource.ADMIN, "admin");

        assertThat(commands.create(replaceTeacher(nepyivoda), "admin").status())
                .isEqualTo(ChangeStatus.PENDING_CONFIRMATION);
    }

    @Test
    void parallelRequestsCannotPromiseOneTeacherToTwoGroups() throws Exception {
        StudentGroup other = fixture.group("4КІ2", 4);
        Lesson otherLesson = fixture.lesson(semester, MONDAY, 2, other, 0, stp, fixture.teacher("Стець О.В.", "Стець"),
                fixture.room("110"));
        CreateChangeRequest forOther = new CreateChangeRequest(ChangeKind.REPLACE_TEACHER, MONDAY, 2, null,
                other.getId(), null, otherLesson.getId(), null, nepyivoda.getId(), null, null, ReasonCode.ABSENT,
                null, null);

        List<Object> results = Parallel.run(() -> commands.create(replaceTeacher(nepyivoda), "admin"),
                () -> commands.create(forOther, "admin"));

        assertThat(results).filteredOn(ChangeDto.class::isInstance).hasSize(1);
        assertThat(results).filteredOn(ConflictException.class::isInstance).singleElement()
                .satisfies(error -> assertThat(((ConflictException) error).getConflicts())
                        .extracting(ConflictDto::kind).containsExactly(ConflictKind.TEACHER));
        assertThat(changes.count()).isOne();
    }

    @Test
    void parallelAbsencesOfOneTeacherDoNotOverlap() throws Exception {
        AbsenceRequests.AbsenceData sameDay = new AbsenceRequests.AbsenceData(MONDAY, MONDAY, List.of(8),
                AbsenceReasonCategory.OTHER, null);

        List<Object> results = Parallel.run(
                () -> absences.report(krentsin.getId(), sameDay, AbsenceSource.ADMIN, "admin"),
                () -> absences.report(krentsin.getId(), sameDay, AbsenceSource.ADMIN, "admin"),
                () -> absences.report(krentsin.getId(), sameDay, AbsenceSource.ADMIN, "admin"));

        assertThat(results).filteredOn(AbsenceDto.class::isInstance).hasSize(1);
        assertThat(results).filteredOn(ConflictException.class::isInstance).hasSize(2)
                .allSatisfy(error -> assertThat(((ConflictException) error).getMessage())
                        .startsWith("Відсутність перетинається з уже зареєстрованою"));
        assertThat(jdbc.queryForObject("SELECT count(*) FROM absence WHERE status = 'ACTIVE'", Integer.class))
                .isOne();
    }

    @Test
    void additionalPairNamesOnlyASubgroupTheGroupHas() {
        fixture.lesson(semester, MONDAY.plusDays(1), 3, group, 1, fixture.discipline("Ін.мова", "Іноземна мова"),
                nepyivoda, fixture.room("110"));

        assertThatThrownBy(() -> commands.create(additional(7), "admin"))
                .isInstanceOfSatisfying(FieldValidationException.class, error -> assertThat(error.getErrors())
                        .containsExactly(new FieldErrorDto("subgroup", "У групи 4КІ1 немає підгрупи 7.")));
        assertThat(commands.create(additional(1), "admin").subgroup()).isEqualTo(1);
    }

    @Test
    void roomOfAGroupStudyingOnlineIsFree() {
        // розпорядження №35: 1ОП2 отримує 403, бо 3ОБ у цей час навчається дистанційно
        Room room403 = fixture.room("403");
        StudentGroup online = fixture.group("3ОБ", 3);
        Lesson remote = fixture.lesson(semester, MONDAY, 4, online, 0, fixture.discipline("ФЕА", "ФЕА"), krentsin,
                room403);
        jdbc.update("UPDATE lesson SET online = true, room_exclusive = false WHERE id = ?", remote.getId());

        ChangeDto additional = commands.create(new CreateChangeRequest(ChangeKind.ADDITIONAL, MONDAY, 4, null,
                group.getId(), null, null, stp.getId(), nepyivoda.getId(), room403.getId(), null, ReasonCode.OTHER,
                null, null), "admin");
        assertThat(additional.status()).isEqualTo(ChangeStatus.PENDING_CONFIRMATION);

        jdbc.update("UPDATE lesson SET online = false, room_exclusive = true WHERE id = ?", remote.getId());
        StudentGroup third = fixture.group("4КІ3", 4);
        assertThatThrownBy(() -> commands.create(new CreateChangeRequest(ChangeKind.ADDITIONAL, MONDAY, 4, null,
                third.getId(), null, null, stp.getId(), null, room403.getId(), null, ReasonCode.OTHER, null, null),
                "admin"))
                .isInstanceOfSatisfying(ConflictException.class, conflict -> assertThat(conflict.getConflicts())
                        .extracting(ConflictDto::kind).contains(ConflictKind.ROOM));
    }

    @Test
    void oneOpenDecisionPerLesson() {
        commands.create(replaceTeacher(nepyivoda), "admin");

        assertThatThrownBy(() -> commands.create(new CreateChangeRequest(ChangeKind.CANCEL, MONDAY, 2, null,
                group.getId(), null, lesson.getId(), null, null, null, null, ReasonCode.ABSENT, null, null), "admin"))
                .isInstanceOf(ConflictException.class)
                .hasMessageContaining("вже є рішення");
    }

    @Test
    void declinedChangeCannotBeAskedAgainOnceTheLessonHasAnotherDecision() {
        ChangeDto declined = commands.create(replaceTeacher(nepyivoda), "admin");
        replies.replyFromBot(declined.id(), nepyivoda.getId(), ConfirmationDecision.DECLINE, null);
        ChangeDto cancel = commands.create(new CreateChangeRequest(ChangeKind.CANCEL, MONDAY, 2, null,
                group.getId(), null, lesson.getId(), null, null, null, null, ReasonCode.ABSENT, null, null), "admin");
        assertThat(cancel.status()).isEqualTo(ChangeStatus.CONFIRMED);

        assertThatThrownBy(() -> commands.requestConfirmation(declined.id(), "admin"))
                .isInstanceOf(ConflictException.class)
                .hasMessageContaining("вже є рішення");
        assertThat(changes.findById(declined.id()).orElseThrow().getStatus()).isEqualTo(ChangeStatus.DECLINED);

        commands.cancel(cancel.id(), "admin");
        assertThat(commands.requestConfirmation(declined.id(), "admin").status())
                .isEqualTo(ChangeStatus.PENDING_CONFIRMATION);
    }

    /**
     * Two teachers declined the lesson one after the other, then the dispatcher asked the first one
     * again: the re-asked (older) change is the lesson's decision, not the newer declined one.
     */
    @Test
    void olderChangeAskedAgainIsTheDecisionOverANewerDeclinedOne() {
        AbsenceDto absence = absences.report(krentsin.getId(), new AbsenceRequests.AbsenceData(MONDAY, MONDAY,
                List.of(2), AbsenceReasonCategory.OTHER, null), AbsenceSource.ADMIN, "admin");
        Teacher stets = fixture.teacher("Стець О.В.", "Стець");
        ChangeDto first = commands.create(replaceTeacher(nepyivoda), "admin");
        replies.replyFromBot(first.id(), nepyivoda.getId(), ConfirmationDecision.DECLINE, null);
        ChangeDto second = commands.create(replaceTeacher(stets), "admin");
        replies.replyFromBot(second.id(), stets.getId(), ConfirmationDecision.DECLINE, null);
        SubstitutionDaySummary declined = overview.summarize(MONDAY);
        assertThat(declined.uncoveredLessons()).isEqualTo(1);
        assertThat(declined.undecidedLessons()).as("a declined lesson is counted in declined, not here").isZero();
        assertThat(declined.declined()).as("two refusals, one lesson to decide").isEqualTo(1);
        assertThat(declined.declinedChanges()).singleElement()
                .satisfies(change -> assertThat(change.changeId()).isEqualTo(second.id()));

        assertThat(commands.requestConfirmation(first.id(), "admin").status())
                .isEqualTo(ChangeStatus.PENDING_CONFIRMATION);

        assertThat(affectedLessons.of(absence.id())).singleElement().satisfies(item -> {
            assertThat(item.decision().changeId()).isEqualTo(first.id());
            assertThat(item.decision().status()).isEqualTo(ChangeStatus.PENDING_CONFIRMATION);
        });
        SubstitutionDaySummary summary = overview.summarize(MONDAY);
        assertThat(summary.uncoveredLessons()).isZero();
        assertThat(summary.declined()).as("the lesson is decided again: no decline alert").isZero();
        assertThat(lessonOptions.plan(absence.id(), MONDAY).lessons()).as("nothing to propose").isEmpty();
    }

    /** DOMAIN H4: UNAVAILABLE excludes a substitute; it does not stop a teacher keeping his own pair. */
    @Test
    void roomChangeKeepsATeacherWhoMarkedHisOwnPairUnavailable() {
        fixture.preference(krentsin, semester, MONDAY, 2, PreferenceKind.UNAVAILABLE);

        ChangeDto roomChange = commands.create(new CreateChangeRequest(ChangeKind.ROOM_CHANGE, MONDAY, 2, null,
                group.getId(), null, lesson.getId(), null, null, fixture.room("7").getId(), null, ReasonCode.OTHER,
                null, null), "admin");

        assertThat(roomChange.status()).isEqualTo(ChangeStatus.CONFIRMED);
    }

    @Test
    void mergeKeepsThePartnerWhoMarkedHisOwnPairUnavailable() {
        Discipline english = fixture.discipline("Ін.мова", "Іноземна мова");
        Lesson first = fixture.lesson(semester, MONDAY, 3, group, 1, english, krentsin, fixture.room("110"));
        Lesson second = fixture.lesson(semester, MONDAY, 3, group, 2, english, nepyivoda, fixture.room("12"));
        fixture.preference(nepyivoda, semester, MONDAY, 3, PreferenceKind.UNAVAILABLE);

        ChangeDto merge = commands.create(new CreateChangeRequest(ChangeKind.MERGE_SUBGROUPS, MONDAY, 3, null,
                group.getId(), null, first.getId(), null, null, null, second.getId(), ReasonCode.ABSENT, null, null),
                "admin");

        assertThat(merge.status()).isEqualTo(ChangeStatus.PENDING_CONFIRMATION);
    }

    @Test
    void substituteWhoMarkedThePairUnavailableIsRefused() {
        fixture.preference(nepyivoda, semester, MONDAY, 2, PreferenceKind.UNAVAILABLE);

        assertThatThrownBy(() -> commands.create(replaceTeacher(nepyivoda), "admin"))
                .isInstanceOfSatisfying(ConflictException.class, conflict -> assertThat(conflict.getConflicts())
                        .singleElement().satisfies(found -> {
                            assertThat(found.kind()).isEqualTo(ConflictKind.UNAVAILABLE);
                            assertThat(found.message())
                                    .isEqualTo("Непийвода М.В. позначив 2 пару (понеділок) як недоступну");
                        }));
    }

    /**
     * Shrinking an absence cancels the decisions of the pairs it no longer covers (with history and
     * an event, so the informed substitute hears about it) and keeps the others.
     */
    @Test
    void absenceEditCancelsOnlyTheChangesOfPairsItNoLongerCovers() {
        EventProbe probe = EventProbe.listen(amqpAdmin, rabbitTemplate, RozkladEvents.SUBSTITUTION_STATUS_CHANGED);
        Lesson third = fixture.lesson(semester, MONDAY, 3, group, 0, stp, krentsin, room);
        Teacher stets = fixture.teacher("Стець О.В.", "Стець");
        AbsenceDto absence = absences.report(krentsin.getId(), new AbsenceRequests.AbsenceData(MONDAY, MONDAY,
                List.of(2, 3), AbsenceReasonCategory.OTHER, null), AbsenceSource.ADMIN, "admin");
        ChangeDto kept = commands.create(replaceOn(lesson, nepyivoda, absence.id()), "admin");
        ChangeDto dropped = commands.create(replaceOn(third, stets, absence.id()), "admin");

        absences.update(absence.id(), krentsin.getId(), new AbsenceRequests.AbsenceData(MONDAY, MONDAY, List.of(2),
                AbsenceReasonCategory.OTHER, null), absence.version(), "admin");

        assertThat(changes.findById(kept.id()).orElseThrow().getStatus())
                .isEqualTo(ChangeStatus.PENDING_CONFIRMATION);
        assertThat(changes.findById(dropped.id()).orElseThrow().getStatus()).isEqualTo(ChangeStatus.CANCELLED);
        assertThat(jdbc.queryForList(
                "SELECT comment FROM change_history WHERE change_id = ? AND to_status = 'CANCELLED'", String.class,
                dropped.id())).containsExactly("Пара більше не входить у відсутність");
        assertThat(probe.await(SubstitutionStatusChanged.class, event -> event.changeId().equals(dropped.id())
                && event.status() == ChangeStatus.CANCELLED, 1, WAIT)).hasSize(1);
        assertThat(probe.await(SubstitutionStatusChanged.class, event -> event.changeId().equals(kept.id())
                && event.status() == ChangeStatus.CANCELLED, 1, Duration.ofSeconds(2))).isEmpty();
    }

    /** A decision belongs to the absence that causes it: cancelling that absence would cancel the decision. */
    @Test
    void decisionIsAttachedOnlyToAnAbsenceThatCoversTheLesson() {
        AbsenceDto otherDay = absences.report(krentsin.getId(), new AbsenceRequests.AbsenceData(MONDAY.plusDays(7),
                MONDAY.plusDays(7), null, AbsenceReasonCategory.OTHER, null), AbsenceSource.ADMIN, "admin");
        AbsenceDto otherPair = absences.report(krentsin.getId(), new AbsenceRequests.AbsenceData(MONDAY, MONDAY,
                List.of(3), AbsenceReasonCategory.OTHER, null), AbsenceSource.ADMIN, "admin");

        for (AbsenceDto absence : List.of(otherDay, otherPair)) {
            assertThatThrownBy(() -> commands.create(replaceOn(lesson, nepyivoda, absence.id()), "admin"))
                    .isInstanceOfSatisfying(BusinessRuleException.class, error -> {
                        assertThat(error.getCode()).isEqualTo("ABSENCE_MISMATCH");
                        assertThat(error.getMessage()).isEqualTo("Ця відсутність не охоплює дату й пару заняття.");
                    });
        }
        assertThat(changes.count()).isZero();
    }

    /** A lesson without a teacher is affected by nobody's absence, whatever slot that absence covers. */
    @Test
    void decisionAboutALessonWithoutATeacherIsAttachedToNoAbsence() {
        Lesson vacant = fixture.lesson(semester, MONDAY, 5, group, 0, stp, null, room);
        AbsenceDto absence = absences.report(krentsin.getId(), new AbsenceRequests.AbsenceData(MONDAY, MONDAY,
                List.of(5), AbsenceReasonCategory.OTHER, null), AbsenceSource.ADMIN, "admin");

        assertThatThrownBy(() -> commands.create(replaceOn(vacant, nepyivoda, absence.id()), "admin"))
                .isInstanceOfSatisfying(BusinessRuleException.class,
                        error -> assertThat(error.getCode()).isEqualTo("ABSENCE_MISMATCH"));
        assertThat(commands.create(replaceOn(vacant, nepyivoda, null), "admin").absenceId()).isNull();
    }

    /** An additional pair makes up for the absence on another day, so its slot is not compared with the absence. */
    @Test
    void makeUpPairKeepsItsAbsenceOnAnotherDay() {
        AbsenceDto absence = absences.report(krentsin.getId(), new AbsenceRequests.AbsenceData(MONDAY, MONDAY, null,
                AbsenceReasonCategory.OTHER, null), AbsenceSource.ADMIN, "admin");

        ChangeDto makeUp = commands.create(new CreateChangeRequest(ChangeKind.ADDITIONAL, MONDAY.plusDays(1), 5, null,
                group.getId(), 0, null, stp.getId(), krentsin.getId(), null, null, ReasonCode.OTHER, "Відпрацювання",
                absence.id()), "admin");

        assertThat(makeUp.absenceId()).isEqualTo(absence.id());
    }

    @Test
    void teacherCannotCancelAnotherTeachersAbsence() {
        LocalDate day = LocalDate.now(clock).with(TemporalAdjusters.next(DayOfWeek.MONDAY));
        Lesson future = fixture.lesson(semester, day, 3, group, 0, stp, krentsin, room);
        AbsenceDto absence = absences.report(krentsin.getId(), new AbsenceRequests.AbsenceData(day, day, null,
                AbsenceReasonCategory.OTHER, null), AbsenceSource.WEB, "krentsin");
        ChangeDto change = commands.create(replaceOn(future, nepyivoda, absence.id()), "admin");
        EventProbe probe = EventProbe.listen(amqpAdmin, rabbitTemplate, RozkladEvents.ABSENCE_CANCELLED);

        assertThatThrownBy(() -> absences.cancelOwn(absence.id(), nepyivoda.getId(), "nepyivoda"))
                .isInstanceOf(AccessDeniedException.class);

        assertThat(absences.get(absence.id()).status()).isEqualTo(AbsenceStatus.ACTIVE);
        assertThat(changes.findById(change.id()).orElseThrow().getStatus())
                .isEqualTo(ChangeStatus.PENDING_CONFIRMATION);
        // відхилене скасування — жодного «Відсутність скасовано» диспетчерам
        assertThat(probe.await(AbsenceCancelled.class, event -> event.absenceId().equals(absence.id()), 1,
                Duration.ofSeconds(2))).isEmpty();
    }

    @Test
    void teacherCannotCancelAnAbsenceThatHasStarted() {
        LocalDate today = LocalDate.now(clock);
        AbsenceDto absence = absences.report(krentsin.getId(), new AbsenceRequests.AbsenceData(today,
                today.plusDays(3), null, AbsenceReasonCategory.OTHER, null), AbsenceSource.WEB, "krentsin");
        EventProbe probe = EventProbe.listen(amqpAdmin, rabbitTemplate, RozkladEvents.ABSENCE_CANCELLED);

        assertThatThrownBy(() -> absences.cancelOwn(absence.id(), krentsin.getId(), "krentsin"))
                .isInstanceOfSatisfying(BusinessRuleException.class,
                        error -> assertThat(error.getCode()).isEqualTo("ABSENCE_STARTED"));
        assertThat(absences.get(absence.id()).status()).isEqualTo(AbsenceStatus.ACTIVE);
        assertThat(probe.await(AbsenceCancelled.class, event -> event.absenceId().equals(absence.id()), 1,
                Duration.ofSeconds(2))).isEmpty();
    }

    @Test
    void teacherCancelsOwnFutureAbsenceWithItsChanges() {
        LocalDate day = LocalDate.now(clock).with(TemporalAdjusters.next(DayOfWeek.MONDAY));
        Lesson future = fixture.lesson(semester, day, 3, group, 0, stp, krentsin, room);
        AbsenceDto absence = absences.report(krentsin.getId(), new AbsenceRequests.AbsenceData(day, day, null,
                AbsenceReasonCategory.OTHER, null), AbsenceSource.WEB, "krentsin");
        ChangeDto change = commands.create(replaceOn(future, nepyivoda, absence.id()), "admin");
        EventProbe probe = EventProbe.listen(amqpAdmin, rabbitTemplate, RozkladEvents.ABSENCE_CANCELLED);

        absences.cancelOwn(absence.id(), krentsin.getId(), "krentsin");

        assertThat(absences.get(absence.id()).status()).isEqualTo(AbsenceStatus.CANCELLED);
        assertThat(changes.findById(change.id()).orElseThrow().getStatus()).isEqualTo(ChangeStatus.CANCELLED);
        // диспетчер дізнається, що викладач сам скасував відсутність
        assertThat(probe.await(AbsenceCancelled.class, event -> event.absenceId().equals(absence.id()), 1, WAIT))
                .singleElement().satisfies(event -> {
                    assertThat(event.cancelledBy()).isEqualTo(AbsenceSource.WEB);
                    assertThat(event.teacherId()).isEqualTo(krentsin.getId());
                    // скасував сам викладач: діяч — його обліковий запис
                    assertThat(event.actorAccountId()).isEqualTo(krentsin.getAccountId());
                    assertThat(event.dateFrom()).isEqualTo(day);
                    assertThat(event.pairs()).isNull();
                });
    }

    @Test
    void teacherReportsOnlyFromTodayOnTheDispatcherAlsoThePast() {
        LocalDate today = LocalDate.now(clock);
        AbsenceRequests.AbsenceData backdated = new AbsenceRequests.AbsenceData(today.minusDays(20), today, null,
                AbsenceReasonCategory.SICK_LEAVE, null);

        for (AbsenceSource teacherSource : List.of(AbsenceSource.WEB, AbsenceSource.BOT)) {
            assertThatThrownBy(() -> absences.report(nepyivoda.getId(), backdated, teacherSource, "nepyivoda"))
                    .isInstanceOfSatisfying(BusinessRuleException.class, error -> {
                        assertThat(error.getCode()).isEqualTo("ABSENCE_IN_PAST");
                        assertThat(error.getMessage()).contains("лише з сьогодні");
                    });
        }
        assertThat(absences.report(nepyivoda.getId(), new AbsenceRequests.AbsenceData(today, today.plusDays(2), null,
                AbsenceReasonCategory.SICK_LEAVE, null), AbsenceSource.WEB, "nepyivoda").dateFrom()).isEqualTo(today);
        assertThat(absences.report(krentsin.getId(), backdated, AbsenceSource.ADMIN, "admin").dateFrom())
                .isEqualTo(today.minusDays(20));
    }

    @Test
    void teacherReportsAtMostNinetyDaysAheadTheDispatcherFurther() {
        LocalDate today = LocalDate.now(clock);
        LocalDate tooFar = today.plusDays(91);
        AbsenceRequests.AbsenceData far = new AbsenceRequests.AbsenceData(tooFar, tooFar, null,
                AbsenceReasonCategory.OTHER, null);

        for (AbsenceSource teacherSource : List.of(AbsenceSource.WEB, AbsenceSource.BOT)) {
            assertThatThrownBy(() -> absences.report(nepyivoda.getId(), far, teacherSource, "nepyivoda"))
                    .isInstanceOfSatisfying(BusinessRuleException.class, error -> {
                        assertThat(error.getCode()).isEqualTo("ABSENCE_TOO_FAR");
                        assertThat(error.getMessage()).contains("90 днів");
                    });
        }
        assertThat(absences.ofTeacher(nepyivoda.getId())).isEmpty();
        LocalDate lastAllowed = today.plusDays(90);
        AbsenceRequests.AbsenceData lastDay = new AbsenceRequests.AbsenceData(lastAllowed, lastAllowed.plusDays(5),
                null, AbsenceReasonCategory.OTHER, null);
        assertThat(absences.report(nepyivoda.getId(), lastDay, AbsenceSource.WEB, "nepyivoda").dateFrom())
                .isEqualTo(lastAllowed);
        assertThat(absences.report(krentsin.getId(), far, AbsenceSource.ADMIN, "admin").dateFrom()).isEqualTo(tooFar);
    }

    @Test
    void teacherReportsAtMostTenAbsencesADayEvenIfHeCancelsThem() {
        LocalDate tomorrow = LocalDate.now(clock).plusDays(1);
        for (int day = 0; day < 10; day++) {
            AbsenceDto reported = absences.report(nepyivoda.getId(), new AbsenceRequests.AbsenceData(
                    tomorrow.plusDays(day), tomorrow.plusDays(day), List.of(1), AbsenceReasonCategory.OTHER, null),
                    day % 2 == 0 ? AbsenceSource.WEB : AbsenceSource.BOT, "nepyivoda");
            if (day < 5) {
                // скасування не повертає ліміт: інакше «повідомив — скасував» знову й знову слав би адмінам Telegram
                absences.cancelOwn(reported.id(), nepyivoda.getId(), "nepyivoda");
            }
        }
        AbsenceRequests.AbsenceData eleventh = new AbsenceRequests.AbsenceData(tomorrow.plusDays(20),
                tomorrow.plusDays(20), null, AbsenceReasonCategory.OTHER, null);

        for (AbsenceSource teacherSource : List.of(AbsenceSource.WEB, AbsenceSource.BOT)) {
            assertThatThrownBy(() -> absences.report(nepyivoda.getId(), eleventh, teacherSource, "nepyivoda"))
                    .isInstanceOfSatisfying(BusinessRuleException.class, error -> {
                        assertThat(error.getCode()).isEqualTo("ABSENCE_LIMIT");
                        assertThat(error.getMessage()).contains("диспетчера");
                    });
        }
        assertThat(absences.ofTeacher(nepyivoda.getId())).hasSize(10);
        assertThat(absences.report(nepyivoda.getId(), eleventh, AbsenceSource.ADMIN, "admin").dateFrom())
                .as("the dispatcher is not limited").isEqualTo(tomorrow.plusDays(20));
        assertThat(absences.report(krentsin.getId(), eleventh, AbsenceSource.WEB, "krentsin").dateFrom())
                .as("the limit is per teacher").isEqualTo(tomorrow.plusDays(20));
    }

    @Test
    void inactiveTeacherNoLongerReportsHimselfTheDispatcherStillDoes() throws Exception {
        MockMvc mvc = ApiTestSupport.mockMvc(context);
        LocalDate tomorrow = LocalDate.now(clock).plusDays(1);
        String period = "\"dateFrom\":\"%s\",\"dateTo\":\"%s\",\"reasonCategory\":\"OTHER\""
                .formatted(tomorrow, tomorrow);
        // викладач звільнився: адміністратор зняв позначку «активний», а обліковий запис і чат ще живі
        jdbc.update("UPDATE teacher SET active = false WHERE id = ?", krentsin.getId());

        mvc.perform(post("/api/me/absences").with(TestJwts.teacher()).contentType(MediaType.APPLICATION_JSON)
                        .content("{" + period + "}"))
                .andExpect(status().isUnprocessableContent())
                .andExpect(jsonPath("$.code").value("TEACHER_INACTIVE"));
        mvc.perform(post("/api/internal/absences").with(TestJwts.service()).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"teacherId\":\"%s\",%s}".formatted(krentsin.getId(), period)))
                .andExpect(status().isUnprocessableContent())
                .andExpect(jsonPath("$.code").value("TEACHER_INACTIVE"))
                .andExpect(jsonPath("$.detail").value(containsString("диспетчера")));
        assertThat(absences.ofTeacher(krentsin.getId())).isEmpty();

        assertThat(absences.report(krentsin.getId(), new AbsenceRequests.AbsenceData(tomorrow, tomorrow, null,
                AbsenceReasonCategory.OTHER, null), AbsenceSource.ADMIN, "admin").dateFrom())
                .as("the dispatcher still records the absence of an inactive teacher").isEqualTo(tomorrow);
    }

    @Test
    void absenceEditNeedsTheVersionItWasMadeFrom() {
        AbsenceRequests.AbsenceData data = new AbsenceRequests.AbsenceData(MONDAY, MONDAY, List.of(3),
                AbsenceReasonCategory.OTHER, "R3");
        AbsenceDto created = absences.report(nepyivoda.getId(), data, AbsenceSource.ADMIN, "admin");
        AbsenceRequests.AbsenceData edited = new AbsenceRequests.AbsenceData(MONDAY, MONDAY, List.of(3),
                AbsenceReasonCategory.PERSONAL, null);

        assertThatThrownBy(() -> absences.update(created.id(), nepyivoda.getId(), edited, null, "admin"))
                .isInstanceOfSatisfying(FieldValidationException.class, error -> assertThat(error.getErrors())
                        .extracting(FieldErrorDto::field).containsExactly("version"));
        assertThatThrownBy(() -> absences.update(created.id(), nepyivoda.getId(), edited, created.version() + 1,
                "admin")).isInstanceOf(ObjectOptimisticLockingFailureException.class);
        assertThat(absences.get(created.id()).comment()).isEqualTo("R3");
        assertThat(absences.update(created.id(), nepyivoda.getId(), edited, created.version(), "admin")
                .reasonCategory()).isEqualTo(AbsenceReasonCategory.PERSONAL);
    }

    @Test
    void lessonOfAnotherDayIsAMismatch() {
        assertThatThrownBy(() -> commands.create(new CreateChangeRequest(ChangeKind.REPLACE_TEACHER, MONDAY.plusDays(1),
                2, null, group.getId(), null, lesson.getId(), null, nepyivoda.getId(), null, null, ReasonCode.ABSENT,
                null, null), "admin"))
                .isInstanceOfSatisfying(BusinessRuleException.class,
                        error -> assertThat(error.getCode()).isEqualTo("CHANGE_LESSON_MISMATCH"));
    }

    @Test
    void staleVersionIsRejected() {
        ChangeDto created = commands.create(replaceTeacher(nepyivoda), "admin");

        assertThatThrownBy(() -> commands.update(created.id(),
                new UpdateChangeRequest(null, ReasonCode.MUTUAL, null, created.version() + 7), "admin"))
                .isInstanceOf(ObjectOptimisticLockingFailureException.class);
        ChangeDto edited = commands.update(created.id(),
                new UpdateChangeRequest(null, ReasonCode.MUTUAL, null, created.version()), "admin");
        assertThat(edited.printedReason()).isEqualTo("Зв.зам.");
        assertThat(edited.version()).isGreaterThan(created.version());
    }

    /**
     * The teacher's confirm and decline, the dispatcher's cancel and edit of one change at the same
     * moment: they queue up on the date lock, one wins and every loser fails with a conflict or a
     * stale version (both 409), never a deadlock or an untranslated error (500).
     */
    @Test
    void concurrentDecisionsOnOneChangeQueueUpAndLosersGetAConflict() throws Exception {
        LocalDate day = LocalDate.now(clock).with(TemporalAdjusters.next(DayOfWeek.MONDAY));
        Lesson future = fixture.lesson(semester, day, 3, group, 0, stp, krentsin, room);
        for (int round = 0; round < 3; round++) {
            ChangeDto created = commands.create(new CreateChangeRequest(ChangeKind.REPLACE_TEACHER, day, 3, null,
                    group.getId(), null, future.getId(), null, nepyivoda.getId(), null, null, ReasonCode.ABSENT, null,
                    null), "admin");

            List<Object> results = Parallel.run(
                    () -> replies.replyAsUser(created.id(), user(nepyivoda), ConfirmationDecision.CONFIRM, null),
                    () -> replies.replyAsUser(created.id(), user(nepyivoda), ConfirmationDecision.DECLINE, null),
                    () -> {
                        commands.cancel(created.id(), "admin");
                        return "cancelled";
                    },
                    () -> commands.update(created.id(), new UpdateChangeRequest(null, ReasonCode.MUTUAL, null,
                            created.version()), "admin"));

            assertThat(results).as("round %d", round).allSatisfy(result -> {
                if (result instanceof RuntimeException failure) {
                    assertThat(failure).isInstanceOfAny(ConflictException.class,
                            OptimisticLockingFailureException.class, jakarta.persistence.OptimisticLockException.class,
                            StaleStateException.class);
                }
            });
            assertThat(results).as("round %d: one decision wins", round)
                    .filteredOn(result -> !(result instanceof RuntimeException)).isNotEmpty();
            Change after = changes.findById(created.id()).orElseThrow();
            if (after.isOpen()) {
                commands.cancel(created.id(), "admin");
            }
        }
    }

    @Test
    void overdueConfirmationIsRemindedExactlyOnce() {
        EventProbe probe = EventProbe.listen(amqpAdmin, rabbitTemplate,
                RozkladEvents.SUBSTITUTION_CONFIRMATION_REQUESTED);
        ChangeDto created = commands.create(replaceTeacher(nepyivoda), "admin");
        Instant passed = clock.instant().minus(Duration.ofMinutes(5));
        transaction.executeWithoutResult(status ->
                changes.findById(created.id()).orElseThrow().startConfirmationRound(passed));

        reminders.remindOverdue();

        assertThat(changes.findById(created.id()).orElseThrow().getRemindedAt()).isNotNull();
        List<SubstitutionConfirmationRequested> sent = probe.await(SubstitutionConfirmationRequested.class,
                event -> event.changeId().equals(created.id()), 2, WAIT);
        assertThat(sent).hasSize(2);
        assertThat(sent.getLast().deadline()).isBefore(sent.getLast().occurredAt());

        assertThat(reminders.remindOverdue()).isZero();
        assertThat(probe.await(SubstitutionConfirmationRequested.class,
                event -> event.changeId().equals(created.id()), 1, Duration.ofSeconds(2))).isEmpty();
    }

    private CreateChangeRequest additional(int subgroup) {
        return new CreateChangeRequest(ChangeKind.ADDITIONAL, MONDAY, 5, null, group.getId(), subgroup, null,
                stp.getId(), nepyivoda.getId(), null, null, ReasonCode.OTHER, "Відпрацювання", null);
    }

    private CreateChangeRequest replaceOn(Lesson target, Teacher substitute, UUID absenceId) {
        return new CreateChangeRequest(ChangeKind.REPLACE_TEACHER, target.getDate(), target.getPairNumber(), null,
                group.getId(), null, target.getId(), null, substitute.getId(), null, null, ReasonCode.ABSENT, null,
                absenceId);
    }

    private CreateChangeRequest replaceTeacher(Teacher substitute) {
        return new CreateChangeRequest(ChangeKind.REPLACE_TEACHER, MONDAY, 2, null, group.getId(), null,
                lesson.getId(), null, substitute.getId(), null, null, ReasonCode.ABSENT, null, null);
    }

    /** The demo account linked to the teacher (fixed ids of the demo seed). */
    private static CurrentUser user(Teacher teacher) {
        String username = TestJwts.KRENTSIN_ID.equals(teacher.getAccountId()) ? "krentsin" : "nepyivoda";
        return new CurrentUser(teacher.getAccountId(), username, Set.of("TEACHER"));
    }
}
