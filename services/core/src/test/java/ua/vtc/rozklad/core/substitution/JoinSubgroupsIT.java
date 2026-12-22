package ua.vtc.rozklad.core.substitution;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.assertj.core.api.Assertions.catchThrowableOfType;
import static org.assertj.core.groups.Tuple.tuple;
import static org.awaitility.Awaitility.await;

import jakarta.persistence.EntityManager;
import java.time.Duration;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.TimeUnit;
import java.util.function.Function;
import java.util.stream.Collectors;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.amqp.core.AmqpAdmin;
import org.springframework.amqp.rabbit.core.RabbitTemplate;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.support.TransactionTemplate;
import ua.vtc.rozklad.contracts.AbsenceReasonCategory;
import ua.vtc.rozklad.contracts.AbsenceSource;
import ua.vtc.rozklad.contracts.ChangeKind;
import ua.vtc.rozklad.contracts.ChangeStatus;
import ua.vtc.rozklad.contracts.ConfirmationDecision;
import ua.vtc.rozklad.contracts.events.OrderPayload;
import ua.vtc.rozklad.contracts.events.OrderPublished;
import ua.vtc.rozklad.contracts.events.RozkladEvents;
import ua.vtc.rozklad.core.accounting.TeacherActivity;
import ua.vtc.rozklad.core.accounting.TeacherActivityProvider;
import ua.vtc.rozklad.core.calendar.Semester;
import ua.vtc.rozklad.core.catalog.Discipline;
import ua.vtc.rozklad.core.catalog.Room;
import ua.vtc.rozklad.core.catalog.StudentGroup;
import ua.vtc.rozklad.core.catalog.Teacher;
import ua.vtc.rozklad.core.order.internal.draft.OrderDrafts;
import ua.vtc.rozklad.core.order.internal.publish.OrderPublication;
import ua.vtc.rozklad.core.order.internal.view.OrderDto;
import ua.vtc.rozklad.core.shared.domain.ReasonCode;
import ua.vtc.rozklad.core.shared.error.ConflictDto;
import ua.vtc.rozklad.core.shared.error.ConflictException;
import ua.vtc.rozklad.core.shared.error.ConflictKind;
import ua.vtc.rozklad.core.shared.error.FieldValidationException;
import ua.vtc.rozklad.core.shared.time.TimeConfig;
import ua.vtc.rozklad.core.substitution.fixture.EventProbe;
import ua.vtc.rozklad.core.substitution.fixture.Parallel;
import ua.vtc.rozklad.core.substitution.fixture.ScheduleFixture;
import ua.vtc.rozklad.core.substitution.internal.absence.AbsenceDto;
import ua.vtc.rozklad.core.substitution.internal.absence.AbsenceRequests;
import ua.vtc.rozklad.core.substitution.internal.absence.AbsenceService;
import ua.vtc.rozklad.core.substitution.internal.absence.AffectedLessons;
import ua.vtc.rozklad.core.substitution.internal.change.ChangeCommands;
import ua.vtc.rozklad.core.substitution.internal.change.ChangeDto;
import ua.vtc.rozklad.core.substitution.internal.change.ChangeQueries;
import ua.vtc.rozklad.core.substitution.internal.change.ChangeReplies;
import ua.vtc.rozklad.core.substitution.internal.change.CreateChangeRequest;
import ua.vtc.rozklad.core.substitution.internal.options.TeacherAvailability;
import ua.vtc.rozklad.core.support.CoreIntegrationTest;
import ua.vtc.rozklad.core.support.TestClock;
import ua.vtc.rozklad.core.timetable.Lesson;
import ua.vtc.rozklad.core.timetable.LessonRepository;

/**
 * A pair taught in subgroups replaced by one whole-group pair of another discipline, as in order №49 of 05.11.2026:
 * «3КІ2 | 1 | Ін.мова | Крисак Л./Харченко О. | Зв.зам. | ТМС | Довгань» and «2ОП1 | 5 | ІГС | Шидловська/Ткач |
 * Зв.зам. | Укр.літ. | Єлісєєва». One change joins both subgroup lessons; both subgroup teachers miss the pair.
 */
@CoreIntegrationTest
class JoinSubgroupsIT {

    private static final LocalDate DATE = LocalDate.of(2026, 11, 5);
    private static final Duration WAIT = Duration.ofSeconds(15);

    @Autowired
    private ChangeCommands commands;

    @Autowired
    private ChangeQueries queries;

    @Autowired
    private ChangeReplies replies;

    @Autowired
    private ChangeRepository changes;

    @Autowired
    private AbsenceService absences;

    @Autowired
    private AffectedLessons affectedLessons;

    @Autowired
    private TeacherAvailability availability;

    @Autowired
    private OrderDrafts drafts;

    @Autowired
    private OrderPublication publication;

    @Autowired
    private LessonRepository lessons;

    @Autowired
    private TeacherActivityProvider teacherActivity;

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

    private ScheduleFixture fixture;
    private Semester semester;
    private StudentGroup ki32;
    private StudentGroup op21;
    private StudentGroup ki31;
    private Teacher krysak;
    private Teacher kharchenko;
    private Teacher dovhan;
    private Teacher shydlovska;
    private Teacher tkach;
    private Teacher yelisieieva;
    private Teacher nepyivoda;
    private Discipline english;
    private Discipline tms;
    private Discipline igs;
    private Discipline ukrLit;
    private Discipline ndks;
    private Room room21;
    private Room room22;
    private Room room30;
    private Lesson krysakFirst;
    private Lesson kharchenkoSecond;
    private Lesson shydlovskaFirst;
    private Lesson tkachSecond;

    @BeforeEach
    void collegeDay() {
        clock.stopAt(DATE.minusDays(1).atTime(10, 0).atZone(TimeConfig.KYIV).toInstant());
        fixture = new ScheduleFixture(transaction, entityManager, jdbc);
        semester = fixture.semester();
        ki32 = fixture.group("3КІ2", 3);
        op21 = fixture.group("2ОП1", 2);
        ki31 = fixture.group("3КІ1", 3);
        krysak = fixture.teacher("Крисак Л.В.", "Крисак Л.");
        kharchenko = fixture.teacher("Харченко О.М.", "Харченко О.");
        dovhan = fixture.teacher("Довгань В.П.", "Довгань");
        shydlovska = fixture.teacher("Шидловська І.В.", "Шидловська");
        tkach = fixture.teacher("Ткач Н.О.", "Ткач");
        yelisieieva = fixture.teacher("Єлісєєва Т.А.", "Єлісєєва");
        nepyivoda = fixture.teacher("Непийвода М.В.", "Непийвода");
        english = fixture.discipline("Ін.мова", "Іноземна мова");
        tms = fixture.discipline("ТМС", "Теорія міжнародних стандартів");
        igs = fixture.discipline("ІГС", "Інженерна графіка та схемотехніка");
        ukrLit = fixture.discipline("Укр.літ.", "Українська література");
        ndks = fixture.discipline("НДКС", "Надійність, діагностика та експлуатація КС і мереж");
        room21 = fixture.room("21");
        room22 = fixture.room("22");
        room30 = fixture.room("30");

        krysakFirst = fixture.lesson(semester, DATE, 1, ki32, 1, english, krysak, room21);
        kharchenkoSecond = fixture.lesson(semester, DATE, 1, ki32, 2, english, kharchenko, room22);
        shydlovskaFirst = fixture.lesson(semester, DATE, 5, op21, 1, igs, shydlovska, room21);
        tkachSecond = fixture.lesson(semester, DATE, 5, op21, 2, igs, tkach, room22);
        fixture.setting("substitution.approvalMode", "AUTO");
    }

    @AfterEach
    void cleanUp() {
        clock.reset();
        fixture.cleanUp();
    }

    @Test
    void joinIsOneOrderRowAndOneWholeGroupLessonAfterPublication() {
        EventProbe probe = EventProbe.listen(amqpAdmin, rabbitTemplate, RozkladEvents.ORDER_PUBLISHED);

        ChangeDto created = commands.create(join(krysakFirst, kharchenkoSecond, tms, dovhan), "admin");

        assertThat(created.kind()).isEqualTo(ChangeKind.REPLACE_DISCIPLINE);
        assertThat(created.status()).isEqualTo(ChangeStatus.CONFIRMED);
        assertThat(created.subgroup()).as("the joined pair is for the whole group").isZero();
        assertThat(created.original().teacher().id()).isEqualTo(krysak.getId());
        assertThat(created.joinLessonId()).isEqualTo(kharchenkoSecond.getId());
        assertThat(created.swapLessonId()).isEqualTo(kharchenkoSecond.getId());
        assertThat(created.joinedOriginal().teacher().id()).isEqualTo(kharchenko.getId());
        assertThat(created.joinedOriginal().discipline().id()).isEqualTo(english.getId());
        assertThat(created.joinedOriginal().room().name()).isEqualTo("22");
        assertThat(created.replacement().teacher().id()).isEqualTo(dovhan.getId());
        assertThat(created.secondSubgroup()).isNull();

        OrderDto draft = drafts.draftFor(DATE);

        assertThat(draft.items()).extracting(JoinSubgroupsIT::printed).containsExactly(
                "3КІ2 | 1 | REPLACEMENT | Ін.мова | Крисак Л./Харченко О. | Зв.зам. | ТМС | Довгань | 21");

        OrderDto published = publication.publish(draft.id(), "admin");

        List<Lesson> pairOne = lessons.findAllByGroupIdAndDateBetweenOrderByDateAscPairNumberAsc(ki32.getId(), DATE,
                DATE).stream().filter(lesson -> lesson.getPairNumber() == 1).toList();
        assertThat(pairOne).filteredOn(Lesson::isScheduled)
                .extracting(Lesson::getSubgroupNumber, Lesson::getDisciplineId, Lesson::getTeacherId, Lesson::getRoomId)
                .containsExactly(tuple(0, tms.getId(), dovhan.getId(), room21.getId()));
        assertThat(pairOne).filteredOn(lesson -> !lesson.isScheduled()).extracting(Lesson::getId)
                .containsExactlyInAnyOrder(krysakFirst.getId(), kharchenkoSecond.getId());
        assertThat(queries.get(created.id()).status()).isEqualTo(ChangeStatus.APPLIED);
        assertThat(probe.await(OrderPublished.class, event -> event.order().id().equals(published.id()), 1, WAIT))
                .singleElement().satisfies(event -> assertThat(event.order().affectedTeachers())
                        .extracting(OrderPayload.AffectedTeacher::teacherId)
                        .contains(krysak.getId(), kharchenko.getId(), dovhan.getId()));
        Map<UUID, TeacherActivity> stats = teacherActivity.activityBetween(DATE, DATE).stream()
                .collect(Collectors.toMap(TeacherActivity::teacherId, Function.identity()));
        assertThat(stats.get(dovhan.getId()).substitutions()).isEqualTo(1);
        assertThat(stats.get(krysak.getId()).missedPairs()).isEqualTo(1);
        assertThat(stats.get(kharchenko.getId()).missedPairs()).as("both subgroup teachers miss the pair")
                .isEqualTo(1);
    }

    /**
     * The other subgroup's lesson had a substitute (an earlier published replacement): the join undoes that cover,
     * the substitute misses nothing of his own, and the absent teacher's pair is counted once.
     */
    @Test
    void joiningASubstitutesLessonUndoesHisCover() {
        commands.create(new CreateChangeRequest(ChangeKind.REPLACE_TEACHER, DATE, 1, null, ki32.getId(), null,
                kharchenkoSecond.getId(), null, nepyivoda.getId(), null, null, ReasonCode.ABSENT, null, null), "admin");
        publication.publish(drafts.draftFor(DATE).id(), "admin");
        Lesson substitutes = lessons.findAllByGroupIdAndDateBetweenOrderByDateAscPairNumberAsc(ki32.getId(), DATE, DATE)
                .stream().filter(lesson -> lesson.isScheduled() && lesson.getSubgroupNumber() == 2).findFirst()
                .orElseThrow();

        ChangeDto created = commands.create(join(krysakFirst, substitutes, tms, dovhan), "admin");
        publication.publish(drafts.draftFor(DATE).id(), "admin");

        assertThat(queries.get(created.id()).status()).isEqualTo(ChangeStatus.APPLIED);
        Map<UUID, TeacherActivity> stats = teacherActivity.activityBetween(DATE, DATE).stream()
                .collect(Collectors.toMap(TeacherActivity::teacherId, Function.identity()));
        assertThat(stats.get(dovhan.getId()).substitutions()).isEqualTo(1);
        assertThat(stats.get(krysak.getId()).missedPairs()).isEqualTo(1);
        assertThat(stats.get(kharchenko.getId()).missedPairs()).isEqualTo(1);
        assertThat(stats).doesNotContainKey(nepyivoda.getId());
    }

    /** The dispatcher may pick either subgroup's lesson; the order prints the subgroups in their order. */
    @Test
    void secondSubgroupPickedFirstStillPrintsSubgroupOneFirst() {
        commands.create(join(tkachSecond, shydlovskaFirst, ukrLit, yelisieieva), "admin");

        assertThat(drafts.draftFor(DATE).items()).extracting(JoinSubgroupsIT::printed).containsExactly(
                "2ОП1 | 5 | REPLACEMENT | ІГС | Шидловська/Ткач | Зв.зам. | Укр.літ. | Єлісєєва | 22");
    }

    @Test
    void roomGivenForTheJoinedPairIsUsed() {
        commands.create(new CreateChangeRequest(ChangeKind.REPLACE_DISCIPLINE, DATE, 1, null, ki32.getId(), null,
                krysakFirst.getId(), tms.getId(), dovhan.getId(), room30.getId(), null, ReasonCode.MUTUAL, null, null,
                null, null, kharchenkoSecond.getId()), "admin");

        assertThat(drafts.draftFor(DATE).items()).extracting(JoinSubgroupsIT::printed).containsExactly(
                "3КІ2 | 1 | REPLACEMENT | Ін.мова | Крисак Л./Харченко О. | Зв.зам. | ТМС | Довгань | 30");
    }

    @Test
    void wholeGroupLessonHasNothingToJoin() {
        Lesson wholeGroup = fixture.lesson(semester, DATE, 3, ki32, 0, ndks, nepyivoda, room30);
        Lesson laterSubgroup = fixture.lesson(semester, DATE, 4, ki32, 2, english, kharchenko, room22);

        assertJoinRefused(join(wholeGroup, laterSubgroup, tms, dovhan), "Ця пара вже для всієї групи, об'єднувати нічого.");
    }

    @Test
    void joinedLessonIsTheOtherSubgroupsLessonOfTheSameGroupDateAndPair() {
        Lesson laterPair = fixture.lesson(semester, DATE, 2, ki32, 2, english, kharchenko, room22);
        Lesson otherGroup = fixture.lesson(semester, DATE, 1, ki31, 2, english, tkach, room30);
        Lesson otherDate = fixture.lesson(semester, DATE.plusDays(1), 1, ki32, 2, english, kharchenko, room22);

        assertJoinRefused(join(krysakFirst, laterPair, tms, dovhan),
                "Об'єднати можна лише з парою іншої підгрупи на цій самій парі.");
        assertJoinRefused(join(krysakFirst, otherGroup, tms, dovhan),
                "Об'єднати можна лише з парою іншої підгрупи тієї самої групи в той самий день.");
        assertJoinRefused(join(krysakFirst, otherDate, tms, dovhan),
                "Об'єднати можна лише з парою іншої підгрупи тієї самої групи в той самий день.");
        assertJoinRefused(join(krysakFirst, krysakFirst, tms, dovhan), "Оберіть пару іншої підгрупи.");
    }

    @Test
    void joinedLessonWithAnotherDecisionIsAConflict() {
        commands.create(new CreateChangeRequest(ChangeKind.CANCEL, DATE, 1, null, ki32.getId(), null,
                kharchenkoSecond.getId(), null, null, null, null, ReasonCode.ABSENT, null, null), "admin");

        assertThatThrownBy(() -> commands.create(join(krysakFirst, kharchenkoSecond, tms, dovhan), "admin"))
                .isInstanceOfSatisfying(ConflictException.class, conflict -> assertThat(conflict.getMessage())
                        .startsWith("Для цього заняття вже є рішення: пари не буде"));
    }

    /** The refusal is the one a second decision about the lesson itself gets, whatever the open decision is. */
    @Test
    void joinedLessonIsRefusedExactlyAsAnOriginalLessonWithAnOpenDecision() {
        for (CreateChangeRequest open : List.of(cover(kharchenkoSecond, nepyivoda), roomChange(kharchenkoSecond),
                merge(krysakFirst, kharchenkoSecond))) {
            ChangeDto decided = commands.create(open, "first");

            ConflictException asOriginal = refused(() -> commands.create(cover(kharchenkoSecond, dovhan), "second"));
            ConflictException asJoined = refused(
                    () -> commands.create(join(krysakFirst, kharchenkoSecond, tms, dovhan), "second"));

            assertThat(asJoined).as("%s", open.kind()).hasMessage(asOriginal.getMessage())
                    .hasMessageStartingWith("Для цього заняття вже є рішення: ");
            assertThat(asJoined.getConflicts()).isEmpty();
            assertThat(changes.findAll()).filteredOn(Change::isOpen).extracting(Change::getId)
                    .containsExactly(decided.id());
            commands.cancel(decided.id(), "first");
        }
    }

    @Test
    void joinedLessonChangedByAPublishedOrderIsAConflict() {
        commands.create(cover(kharchenkoSecond, nepyivoda), "admin");
        publication.publish(drafts.draftFor(DATE).id(), "admin");

        assertThat(refused(() -> commands.create(join(krysakFirst, kharchenkoSecond, tms, dovhan), "admin")))
                .hasMessage("Пару іншої підгрупи вже скасовано або змінено опублікованим розпорядженням.");
        assertThat(changes.findAll()).noneMatch(Change::isOpen);
    }

    /** A block names no original lesson: the slot it promised refuses both requests in the same way. */
    @Test
    void joinedLessonUnderAnOpenBlockIsRefusedAsAnOriginalLesson() {
        ChangeDto block = commands.create(new CreateChangeRequest(ChangeKind.BLOCK, DATE, 1, 1, ki32.getId(), 2, null,
                ndks.getId(), nepyivoda.getId(), room30.getId(), null, ReasonCode.OTHER, null, null), "first");

        ConflictException asOriginal = refused(() -> commands.create(cover(kharchenkoSecond, dovhan), "second"));
        ConflictException asJoined = refused(
                () -> commands.create(join(krysakFirst, kharchenkoSecond, tms, dovhan), "second"));

        assertThat(asJoined).hasMessage(asOriginal.getMessage());
        assertThat(asJoined.getConflicts()).isNotEmpty().allMatch(ConflictDto::isHard);
        assertThat(changes.findAll()).extracting(Change::getId).containsExactly(block.id());
    }

    @Test
    void declinedJoinIsNotAskedAgainOnceAPublishedOrderChangedTheJoinedLesson() {
        fixture.setting("substitution.approvalMode", "CONFIRM");
        ChangeDto declined = commands.create(join(krysakFirst, kharchenkoSecond, tms, dovhan), "admin");
        replies.replyFromBot(declined.id(), dovhan.getId(), ConfirmationDecision.DECLINE, null);
        fixture.setting("substitution.approvalMode", "AUTO");
        commands.create(cover(kharchenkoSecond, nepyivoda), "admin");
        publication.publish(drafts.draftFor(DATE).id(), "admin");

        assertThat(refused(() -> commands.requestConfirmation(declined.id(), "admin")))
                .hasMessage("Розклад змінився: це рішення вже не можна застосувати.");
        assertThat(queries.get(declined.id()).status()).isEqualTo(ChangeStatus.DECLINED);
    }

    /** Two people at once: the join waits for the decision about the partner lesson that is being saved. */
    @Test
    void joinWaitsForADecisionBeingMadeAboutTheJoinedLesson() throws Exception {
        Object joined = whileOpen(() -> commands.create(cover(kharchenkoSecond, nepyivoda), "first"),
                () -> commands.create(join(krysakFirst, kharchenkoSecond, tms, dovhan), "second"));

        assertAlreadyDecided(joined, "заміна викладача");
        assertThat(changes.findAll()).singleElement()
                .satisfies(change -> assertThat(change.getOriginalLessonId()).isEqualTo(kharchenkoSecond.getId()));
    }

    @Test
    void decisionAboutTheJoinedLessonWaitsForAJoinBeingMade() throws Exception {
        Object covered = whileOpen(
                () -> commands.create(join(krysakFirst, kharchenkoSecond, tms, dovhan), "first"),
                () -> commands.create(cover(kharchenkoSecond, nepyivoda), "second"));

        assertAlreadyDecided(covered, "заміна дисципліни");
        assertThat(changes.findAll()).singleElement()
                .satisfies(change -> assertThat(change.getJoinLessonId()).isEqualTo(kharchenkoSecond.getId()));
    }

    /** The same two lessons joined from both sides and a cover of one of them: exactly one is saved, no deadlock. */
    @Test
    void parallelJoinsFromBothSidesSaveOneDecision() throws Exception {
        for (int round = 0; round < 5; round++) {
            List<Object> results = Parallel.run(
                    () -> commands.create(join(krysakFirst, kharchenkoSecond, tms, dovhan), "first"),
                    () -> commands.create(join(kharchenkoSecond, krysakFirst, ukrLit, yelisieieva), "second"),
                    () -> commands.create(cover(kharchenkoSecond, nepyivoda), "third"));

            assertThat(results).as("round %d", round).filteredOn(ChangeDto.class::isInstance).hasSize(1);
            assertThat(results).filteredOn(result -> !(result instanceof ChangeDto)).hasSize(2)
                    .allSatisfy(result -> assertAlreadyDecided(result, ""));
            List<Change> open = changes.findAll().stream().filter(Change::isOpen).toList();
            assertThat(open).as("round %d", round).hasSize(1);
            commands.cancel(open.getFirst().getId(), "admin");
        }
    }

    @Test
    void declinedJoinIsNotAskedAgainOnceTheJoinedLessonHasAnotherDecision() {
        fixture.setting("substitution.approvalMode", "CONFIRM");
        ChangeDto declined = commands.create(join(krysakFirst, kharchenkoSecond, tms, dovhan), "admin");
        replies.replyFromBot(declined.id(), dovhan.getId(), ConfirmationDecision.DECLINE, null);
        commands.create(cover(kharchenkoSecond, nepyivoda), "admin");

        assertAlreadyDecided(refused(() -> commands.requestConfirmation(declined.id(), "admin")), "заміна викладача");
        assertThat(queries.get(declined.id()).status()).isEqualTo(ChangeStatus.DECLINED);
    }

    @Test
    void openJoinIsTheDecisionAboutTheJoinedLesson() {
        ChangeDto created = commands.create(join(krysakFirst, kharchenkoSecond, tms, dovhan), "admin");

        assertThatThrownBy(() -> commands.create(new CreateChangeRequest(ChangeKind.CANCEL, DATE, 1, null,
                ki32.getId(), null, kharchenkoSecond.getId(), null, null, null, null, ReasonCode.ABSENT, null, null),
                "admin")).isInstanceOfSatisfying(ConflictException.class, conflict -> assertThat(conflict.getMessage())
                .startsWith("Для цього заняття вже є рішення: заміна дисципліни"));

        // Харченко reported absent afterwards: his lesson is already decided by the join
        AbsenceDto absence = absences.report(kharchenko.getId(), new AbsenceRequests.AbsenceData(DATE, DATE,
                List.of(1), AbsenceReasonCategory.OTHER, null), AbsenceSource.ADMIN, "admin");
        assertThat(affectedLessons.of(absence.id())).singleElement().satisfies(affected -> {
            assertThat(affected.lesson().id()).isEqualTo(kharchenkoSecond.getId());
            assertThat(affected.decision().changeId()).isEqualTo(created.id());
        });
    }

    @Test
    void bothSubgroupTeachersAreFreeAtTheJoinedPair() {
        commands.create(join(krysakFirst, kharchenkoSecond, tms, dovhan), "admin");
        Lesson ki31Pair1 = fixture.lesson(semester, DATE, 1, ki31, 0, ndks, nepyivoda, room30);

        assertThat(availability.of(ki31Pair1.getId(), "Харченко")).singleElement()
                .satisfies(item -> assertThat(item.status()).isEqualTo(TeacherAvailability.Status.FREE));
        assertThat(availability.of(ki31Pair1.getId(), "Довгань")).singleElement()
                .satisfies(item -> assertThat(item.status()).isEqualTo(TeacherAvailability.Status.BUSY));
    }

    @Test
    void newTeacherBusyAtThePairIsAConflict() {
        fixture.lesson(semester, DATE, 1, ki31, 0, ndks, dovhan, room30);

        assertThatThrownBy(() -> commands.create(join(krysakFirst, kharchenkoSecond, tms, dovhan), "admin"))
                .isInstanceOfSatisfying(ConflictException.class, conflict -> assertThat(conflict.getConflicts())
                        .singleElement().satisfies(found -> {
                            assertThat(found.kind()).isEqualTo(ConflictKind.TEACHER);
                            assertThat(found.message()).startsWith("Довгань В.П. уже має 1 пару: група 3КІ1");
                        }));
    }

    @Test
    void joinedPairIsNotSplitAgain() {
        assertJoinRefused(new CreateChangeRequest(ChangeKind.REPLACE_DISCIPLINE, DATE, 1, null, ki32.getId(), null,
                        krysakFirst.getId(), tms.getId(), dovhan.getId(), null, null, ReasonCode.MUTUAL, null, null,
                        nepyivoda.getId(), null, kharchenkoSecond.getId()),
                "Пару не можна водночас поділити на підгрупи й об'єднати для всієї групи");
    }

    /** Runs {@code second} while the transaction of {@code first} is open; returns what it returned or threw. */
    private Object whileOpen(Callable<?> first, Callable<?> second) throws Exception {
        CompletableFuture<Object> waiting = new CompletableFuture<>();
        transaction.executeWithoutResult(status -> {
            try {
                first.call();
            } catch (Exception failure) {
                throw new IllegalStateException(failure);
            }
            Thread.ofPlatform().daemon().start(() -> {
                try {
                    waiting.complete(second.call());
                } catch (Exception failure) {
                    waiting.completeExceptionally(failure);
                }
            });
            await().atMost(WAIT).until(() -> waiting.isDone() || jdbc.queryForObject(
                    "SELECT count(*) FROM pg_locks WHERE NOT granted", Long.class) > 0);
            assertThat(waiting).as("the second request waits for the first one").isNotDone();
        });
        try {
            return waiting.get(WAIT.toSeconds(), TimeUnit.SECONDS);
        } catch (ExecutionException failure) {
            return failure.getCause();
        }
    }

    private static ConflictException refused(Callable<?> request) {
        return catchThrowableOfType(ConflictException.class, request::call);
    }

    private static void assertAlreadyDecided(Object result, String decision) {
        assertThat(result).isInstanceOfSatisfying(ConflictException.class, conflict -> assertThat(conflict)
                .hasMessageStartingWith("Для цього заняття вже є рішення: " + decision));
    }

    private static CreateChangeRequest cover(Lesson lesson, Teacher teacher) {
        return new CreateChangeRequest(ChangeKind.REPLACE_TEACHER, lesson.getDate(), lesson.getPairNumber(), null,
                lesson.getGroupId(), null, lesson.getId(), null, teacher.getId(), null, null, ReasonCode.ABSENT, null,
                null);
    }

    private CreateChangeRequest roomChange(Lesson lesson) {
        return new CreateChangeRequest(ChangeKind.ROOM_CHANGE, lesson.getDate(), lesson.getPairNumber(), null,
                lesson.getGroupId(), null, lesson.getId(), null, null, room30.getId(), null, ReasonCode.OTHER, null,
                null);
    }

    private static CreateChangeRequest merge(Lesson original, Lesson partner) {
        return new CreateChangeRequest(ChangeKind.MERGE_SUBGROUPS, original.getDate(), original.getPairNumber(), null,
                original.getGroupId(), null, original.getId(), null, null, null, partner.getId(), ReasonCode.ABSENT,
                null, null);
    }

    private void assertJoinRefused(CreateChangeRequest request, String message) {
        assertThatThrownBy(() -> commands.create(request, "admin"))
                .isInstanceOfSatisfying(FieldValidationException.class, error -> assertThat(error.getErrors())
                        .singleElement().satisfies(field -> {
                            assertThat(field.field()).isEqualTo("joinLessonId");
                            assertThat(field.message()).isEqualTo(message);
                        }));
    }

    private static CreateChangeRequest join(Lesson original, Lesson joined, Discipline discipline, Teacher teacher) {
        return new CreateChangeRequest(ChangeKind.REPLACE_DISCIPLINE, original.getDate(), original.getPairNumber(),
                null, original.getGroupId(), null, original.getId(), discipline.getId(), teacher.getId(), null, null,
                ReasonCode.MUTUAL, null, null, null, null, joined.getId());
    }

    private static String printed(OrderDto.Item item) {
        return String.join(" | ", item.groupCode(), item.pairLabel(), item.rowType().name(),
                text(item.fromDiscipline()), text(item.fromTeacher()), text(item.reasonText()),
                text(item.toDiscipline()), text(item.toTeacher()), text(item.roomText()));
    }

    private static String text(String value) {
        return value == null ? "" : value;
    }
}
