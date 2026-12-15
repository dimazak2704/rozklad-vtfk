package ua.vtc.rozklad.core.substitution;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import jakarta.persistence.EntityManager;
import java.time.Duration;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.function.Function;
import java.util.stream.Collectors;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.amqp.core.AmqpAdmin;
import org.springframework.amqp.rabbit.core.RabbitTemplate;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.access.AccessDeniedException;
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
import ua.vtc.rozklad.core.timetable.TimetableVersion;
import ua.vtc.rozklad.core.catalog.StudentGroup;
import ua.vtc.rozklad.core.catalog.Teacher;
import ua.vtc.rozklad.core.order.internal.draft.OrderDrafts;
import ua.vtc.rozklad.core.order.internal.publish.OrderPublication;
import ua.vtc.rozklad.core.order.internal.view.OrderDto;
import ua.vtc.rozklad.core.shared.domain.ReasonCode;
import ua.vtc.rozklad.core.shared.error.BusinessRuleException;
import ua.vtc.rozklad.core.shared.error.ConflictException;
import ua.vtc.rozklad.core.shared.error.ConflictKind;
import ua.vtc.rozklad.core.shared.error.FieldErrorDto;
import ua.vtc.rozklad.core.shared.error.FieldValidationException;
import ua.vtc.rozklad.core.shared.time.TimeConfig;
import ua.vtc.rozklad.core.substitution.fixture.EventProbe;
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
import ua.vtc.rozklad.core.substitution.internal.change.UpdateChangeRequest;
import ua.vtc.rozklad.core.substitution.internal.options.TeacherAvailability;
import ua.vtc.rozklad.core.support.CoreIntegrationTest;
import ua.vtc.rozklad.core.support.TestClock;
import ua.vtc.rozklad.core.timetable.Lesson;
import ua.vtc.rozklad.core.timetable.LessonRepository;

/**
 * A whole-group pair replaced by a discipline taught in two subgroups, as on 15.12.2026: 4КІ1, pair 2, ЕУ
 * (Алексєєнко) for the whole group became Ін.мова, subgroup 1 Гарболінська, subgroup 2 Прокопчук, «Зв.зам.».
 * One change, one order row, two subgroup lessons after publication; both teachers are assigned.
 */
@CoreIntegrationTest
class SplitIntoSubgroupsIT {

    private static final LocalDate DATE = LocalDate.of(2026, 12, 15);
    private static final Duration WAIT = Duration.ofSeconds(15);

    @Autowired
    private ChangeCommands commands;

    @Autowired
    private ChangeQueries queries;

    @Autowired
    private ChangeReplies replies;

    @Autowired
    private AbsenceService absences;

    @Autowired
    private AffectedLessons affectedLessons;

    @Autowired
    private SubstitutionOverview overview;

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
    private StudentGroup ki41;
    private StudentGroup ki42;
    private Teacher alekseienko;
    private Teacher harbolinska;
    private Teacher prokopchuk;
    private Teacher nepyivoda;
    private Discipline eu;
    private Discipline english;
    private Discipline ndks;
    private Room room6;
    private Room room11;
    private Room room12;
    private Lesson euLesson;
    private Lesson englishFirstSubgroup;

    @BeforeEach
    void collegeDay() {
        clock.stopAt(DATE.minusDays(1).atTime(10, 0).atZone(TimeConfig.KYIV).toInstant());
        fixture = new ScheduleFixture(transaction, entityManager, jdbc);
        semester = fixture.semester();
        ki41 = fixture.group("4КІ1", 4);
        ki42 = fixture.group("4КІ2", 4);
        alekseienko = fixture.teacher("Алексєєнко О.А.", "Алексєєнко");
        harbolinska = fixture.teacher("Гарболінська Н.В.", "Гарболінська");
        prokopchuk = fixture.teacher("Прокопчук О.В.", "Прокопчук");
        nepyivoda = fixture.teacher("Непийвода М.В.", "Непийвода");
        eu = fixture.discipline("ЕУ", "Економіка та управління ІТ-проєктами");
        english = fixture.discipline("Ін.мова", "Іноземна мова");
        ndks = fixture.discipline("НДКС", "Надійність, діагностика та експлуатація КС і мереж");
        room6 = fixture.room("6");
        room11 = fixture.room("11");
        room12 = fixture.room("12");

        euLesson = fixture.lesson(semester, DATE, 2, ki41, 0, eu, alekseienko, room6);
        // 4КІ1 ділиться на підгрупи на Ін.мові (наступного дня); 4КІ2 — ні
        englishFirstSubgroup = fixture.lesson(semester, DATE.plusDays(1), 1, ki41, 1, english, harbolinska, room11);
        fixture.lesson(semester, DATE.plusDays(1), 1, ki41, 2, english, prokopchuk, room12);
        fixture.lesson(semester, DATE, 3, ki42, 0, ndks, nepyivoda, room6);
        // режим запиту не має значення: поділ погоджує диспетчер для обох викладачів
        fixture.setting("substitution.approvalMode", "CONFIRM");
    }

    @AfterEach
    void cleanUp() {
        clock.reset();
        fixture.cleanUp();
    }

    @Test
    void splitIsOneOrderRowAndTwoSubgroupLessonsAfterPublication() {
        EventProbe probe = EventProbe.listen(amqpAdmin, rabbitTemplate, RozkladEvents.ORDER_PUBLISHED);

        ChangeDto created = commands.create(split(euLesson, harbolinska, prokopchuk, room12), "admin");

        assertThat(created.status()).isEqualTo(ChangeStatus.CONFIRMED);
        assertThat(created.approvalMode()).isEqualTo(ApprovalMode.AUTO);
        assertThat(created.subgroup()).isZero();
        assertThat(created.replacement().teacher().id()).isEqualTo(harbolinska.getId());
        assertThat(created.replacement().room()).as("subgroup 1 keeps the lesson's room").isNull();
        assertThat(created.secondSubgroup().teacher().id()).isEqualTo(prokopchuk.getId());
        assertThat(created.secondSubgroup().discipline().id()).isEqualTo(english.getId());
        assertThat(created.secondSubgroup().room().name()).isEqualTo("12");
        assertThat(created.printedReason()).isEqualTo("Зв.зам.");
        // обидва викладачі бачать зміну в кабінеті («Мої заміни»)
        assertThat(queries.assignedTo(harbolinska.getId(), null)).extracting(ChangeDto::id).containsExactly(created.id());
        assertThat(queries.assignedTo(prokopchuk.getId(), null)).extracting(ChangeDto::id).containsExactly(created.id());

        OrderDto draft = drafts.draftFor(DATE);

        assertThat(draft.items()).extracting(SplitIntoSubgroupsIT::printed).containsExactly(
                "4КІ1 | 2 | REPLACEMENT | ЕУ | Алексєєнко | Зв.зам. | Ін.мова | Гарболінська/Прокопчук | 6/12");

        OrderDto published = publication.publish(draft.id(), "admin");

        List<Lesson> pairTwo = lessons.findAllByGroupIdAndDateBetweenOrderByDateAscPairNumberAsc(ki41.getId(), DATE,
                DATE).stream().filter(lesson -> lesson.getPairNumber() == 2).toList();
        assertThat(pairTwo).filteredOn(Lesson::isScheduled)
                .extracting(Lesson::getSubgroupNumber, Lesson::getDisciplineId, Lesson::getTeacherId, Lesson::getRoomId)
                .containsExactlyInAnyOrder(
                        org.assertj.core.groups.Tuple.tuple(1, english.getId(), harbolinska.getId(), room6.getId()),
                        org.assertj.core.groups.Tuple.tuple(2, english.getId(), prokopchuk.getId(), room12.getId()));
        assertThat(pairTwo).filteredOn(lesson -> lesson.getId().equals(euLesson.getId()))
                .singleElement().satisfies(lesson -> assertThat(lesson.isScheduled()).isFalse());
        assertThat(queries.get(created.id()).status()).isEqualTo(ChangeStatus.APPLIED);
        assertThat(probe.await(OrderPublished.class, event -> event.order().id().equals(published.id()), 1, WAIT))
                .singleElement().satisfies(event -> assertThat(event.order().affectedTeachers())
                        .extracting(OrderPayload.AffectedTeacher::teacherId)
                        .contains(alekseienko.getId(), harbolinska.getId(), prokopchuk.getId()));
        Map<UUID, TeacherActivity> stats = teacherActivity.activityBetween(DATE, DATE).stream()
                .collect(Collectors.toMap(TeacherActivity::teacherId, Function.identity()));
        assertThat(stats.get(harbolinska.getId()).substitutions()).isEqualTo(1);
        assertThat(stats.get(prokopchuk.getId()).substitutions()).isEqualTo(1);
        assertThat(stats.get(alekseienko.getId()).missedPairs()).isEqualTo(1);
    }

    @Test
    void subgroupOneKeepsTheLessonsRoomEvenWhenItsTeacherHasAUsualRoom() {
        // Гарболінська зазвичай веде Ін.мову в 4КІ1 в 11, і 11 у цю пару вільна
        TimetableVersion published = fixture.publishedVersion(semester);
        fixture.templateLesson(published, DATE.getDayOfWeek().getValue(), 4, ki41, english, harbolinska, room11);

        ChangeDto created = commands.create(split(euLesson, harbolinska, prokopchuk, room12), "admin");

        assertThat(created.replacement().room()).as("subgroup 1 stays in the lesson's room 6").isNull();
        assertThat(drafts.draftFor(DATE).items()).extracting(SplitIntoSubgroupsIT::printed).containsExactly(
                "4КІ1 | 2 | REPLACEMENT | ЕУ | Алексєєнко | Зв.зам. | Ін.мова | Гарболінська/Прокопчук | 6/12");
    }

    @Test
    void editingTheRoomKeepsTheSecondSubgroup() {
        ChangeDto created = commands.create(split(euLesson, harbolinska, prokopchuk, room12), "admin");

        ChangeDto edited = commands.update(created.id(),
                new UpdateChangeRequest(room11.getId(), ReasonCode.MUTUAL, null, created.version()), "admin");

        assertThat(edited.replacement().room().name()).isEqualTo("11");
        assertThat(edited.secondSubgroup().teacher().id()).isEqualTo(prokopchuk.getId());
        assertThat(edited.secondSubgroup().room().name()).isEqualTo("12");
        assertThat(drafts.draftFor(DATE).items()).extracting(SplitIntoSubgroupsIT::printed).containsExactly(
                "4КІ1 | 2 | REPLACEMENT | ЕУ | Алексєєнко | Зв.зам. | Ін.мова | Гарболінська/Прокопчук | 11/12");
    }

    @Test
    void bothSubgroupsCannotShareASingleRoom() {
        assertThatThrownBy(() -> commands.create(split(euLesson, harbolinska, prokopchuk, room6), "admin"))
                .isInstanceOfSatisfying(ConflictException.class, conflict -> assertThat(conflict.getConflicts())
                        .extracting(found -> found.kind()).containsExactly(ConflictKind.ROOM));
    }

    @Test
    void onlyAWholeGroupLessonIsSplit() {
        assertThatThrownBy(() -> commands.create(new CreateChangeRequest(ChangeKind.REPLACE_DISCIPLINE,
                DATE.plusDays(1), 1, null, ki41.getId(), null, englishFirstSubgroup.getId(), eu.getId(),
                alekseienko.getId(), null, null, ReasonCode.MUTUAL, null, null, prokopchuk.getId(), null), "admin"))
                .isInstanceOfSatisfying(FieldValidationException.class, error -> assertThat(error.getErrors())
                        .extracting(FieldErrorDto::field).containsExactly("secondTeacherId"));
    }

    @Test
    void subgroupsHaveDifferentTeachers() {
        assertThatThrownBy(() -> commands.create(split(euLesson, prokopchuk, prokopchuk, room12), "admin"))
                .isInstanceOfSatisfying(FieldValidationException.class, error -> assertThat(error.getErrors())
                        .extracting(FieldErrorDto::field).containsExactly("secondTeacherId"));
    }

    @Test
    void groupWithoutSubgroupsIsNotSplit() {
        Lesson ki42Ndks = lessons.findAllByGroupIdAndDateBetweenOrderByDateAscPairNumberAsc(ki42.getId(), DATE, DATE)
                .getFirst();
        assertThatThrownBy(() -> commands.create(new CreateChangeRequest(ChangeKind.REPLACE_DISCIPLINE, DATE, 3, null,
                ki42.getId(), null, ki42Ndks.getId(), english.getId(), harbolinska.getId(), null, null,
                ReasonCode.MUTUAL, null, null, prokopchuk.getId(), null), "admin"))
                .isInstanceOfSatisfying(FieldValidationException.class, error -> assertThat(error.getErrors())
                        .extracting(FieldErrorDto::message).containsExactly("Група 4КІ2 не ділиться на підгрупи 1 і 2."));
    }

    @Test
    void secondTeacherBusyAtThePairIsAConflict() {
        fixture.lesson(semester, DATE, 2, ki42, 0, english, prokopchuk, room11);

        assertThatThrownBy(() -> commands.create(split(euLesson, harbolinska, prokopchuk, room12), "admin"))
                .isInstanceOfSatisfying(ConflictException.class, conflict -> assertThat(conflict.getConflicts())
                        .singleElement().satisfies(found -> {
                            assertThat(found.kind()).isEqualTo(ConflictKind.TEACHER);
                            assertThat(found.message()).startsWith("Прокопчук О.В. уже має 2 пару: група 4КІ2");
                        }));
    }

    /** An open split promises both its teachers and both its rooms to other decisions of the date. */
    @Test
    void openSplitHoldsTheSecondTeacherAndTheSecondRoom() {
        commands.create(split(euLesson, harbolinska, prokopchuk, room12), "admin");
        Lesson ki42Pair2 = fixture.lesson(semester, DATE, 2, ki42, 0, ndks, nepyivoda, room11);

        assertThat(availability.of(ki42Pair2.getId(), "Прокопчук")).singleElement().satisfies(item -> {
            assertThat(item.status()).isEqualTo(TeacherAvailability.Status.BUSY);
            assertThat(item.detail()).isEqualTo("2 пара, 4КІ1");
        });

        assertThatThrownBy(() -> commands.create(new CreateChangeRequest(ChangeKind.REPLACE_TEACHER, DATE, 2, null,
                ki42.getId(), null, ki42Pair2.getId(), null, prokopchuk.getId(), null, null, ReasonCode.ABSENT, null,
                null), "admin"))
                .isInstanceOfSatisfying(ConflictException.class, conflict -> assertThat(conflict.getConflicts())
                        .extracting(found -> found.message())
                        .containsExactly("Прокопчук О.В. уже призначений на 2 пару в групі 4КІ1 (зміна ще не опублікована)"));
        assertThatThrownBy(() -> commands.create(new CreateChangeRequest(ChangeKind.ROOM_CHANGE, DATE, 2, null,
                ki42.getId(), null, ki42Pair2.getId(), null, null, room12.getId(), null, ReasonCode.OTHER, null,
                null), "admin"))
                .isInstanceOfSatisfying(ConflictException.class, conflict -> assertThat(conflict.getConflicts())
                        .extracting(found -> found.kind()).containsExactly(ConflictKind.ROOM));
    }

    @Test
    void absentSecondTeacherCannotTakeTheSubgroup() {
        absences.report(prokopchuk.getId(), new AbsenceRequests.AbsenceData(DATE, DATE, List.of(2),
                AbsenceReasonCategory.OTHER, null), AbsenceSource.ADMIN, "admin");

        assertThatThrownBy(() -> commands.create(split(euLesson, harbolinska, prokopchuk, room12), "admin"))
                .isInstanceOfSatisfying(ConflictException.class, conflict -> assertThat(conflict.getConflicts())
                        .singleElement().satisfies(found -> {
                            assertThat(found.kind()).isEqualTo(ConflictKind.UNAVAILABLE);
                            assertThat(found.message()).isEqualTo("Прокопчук О.В. відсутній 15.12.2026 на 2 парі");
                        }));
    }

    @Test
    void secondTeacherReportedAbsentLaterIsShownAsAnAbsentSubstitute() {
        ChangeDto created = commands.create(split(euLesson, harbolinska, prokopchuk, room12), "admin");

        AbsenceDto absence = absences.report(prokopchuk.getId(), new AbsenceRequests.AbsenceData(DATE, DATE,
                List.of(2), AbsenceReasonCategory.OTHER, null), AbsenceSource.ADMIN, "admin");

        assertThat(affectedLessons.of(absence.id())).filteredOn(affected -> affected.asSubstitute())
                .singleElement().satisfies(affected -> {
                    assertThat(affected.lesson().id()).isEqualTo(euLesson.getId());
                    assertThat(affected.decision().changeId()).isEqualTo(created.id());
                });
        assertThat(overview.summarize(DATE).absentSubstitutes()).singleElement().satisfies(found -> {
            assertThat(found.changeId()).isEqualTo(created.id());
            assertThat(found.teacherName()).isEqualTo("Прокопчук О.В.");
        });
        assertThatThrownBy(() -> commands.confirm(created.id(), "admin")).isInstanceOf(ConflictException.class);
    }

    @Test
    void splitIsNotAskedOrAnsweredByOneTeacher() {
        ChangeDto created = commands.create(split(euLesson, harbolinska, prokopchuk, room12), "admin");

        assertThatThrownBy(() -> commands.requestConfirmation(created.id(), "admin"))
                .isInstanceOfSatisfying(BusinessRuleException.class,
                        error -> assertThat(error.getCode()).isEqualTo("CHANGE_SPLIT_SUBGROUPS"));
        // the teacher of subgroup 2 is assigned (not 403), but the change no longer waits for an answer
        assertThatThrownBy(() -> replies.replyFromBot(created.id(), prokopchuk.getId(), ConfirmationDecision.DECLINE,
                null)).isInstanceOf(ConflictException.class);
        assertThatThrownBy(() -> replies.replyFromBot(created.id(), nepyivoda.getId(), ConfirmationDecision.DECLINE,
                null)).isInstanceOf(AccessDeniedException.class);
    }

    private CreateChangeRequest split(Lesson original, Teacher first, Teacher second, Room secondRoom) {
        return new CreateChangeRequest(ChangeKind.REPLACE_DISCIPLINE, original.getDate(), original.getPairNumber(),
                null, original.getGroupId(), null, original.getId(), english.getId(), first.getId(), null, null,
                ReasonCode.MUTUAL, null, null, second.getId(), secondRoom == null ? null : secondRoom.getId());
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
