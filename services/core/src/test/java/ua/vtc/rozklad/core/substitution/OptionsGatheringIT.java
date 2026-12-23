package ua.vtc.rozklad.core.substitution;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.assertj.core.api.Assumptions.assumeThat;

import jakarta.persistence.EntityManager;
import java.time.DayOfWeek;
import java.time.LocalDate;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.function.Supplier;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.support.TransactionTemplate;
import ua.vtc.rozklad.contracts.AbsenceReasonCategory;
import ua.vtc.rozklad.contracts.AbsenceSource;
import ua.vtc.rozklad.contracts.ChangeKind;
import ua.vtc.rozklad.contracts.ChangeStatus;
import ua.vtc.rozklad.contracts.ConfirmationDecision;
import ua.vtc.rozklad.core.calendar.Semester;
import ua.vtc.rozklad.core.catalog.Discipline;
import ua.vtc.rozklad.core.catalog.Room;
import ua.vtc.rozklad.core.catalog.StudentGroup;
import ua.vtc.rozklad.core.catalog.Teacher;
import ua.vtc.rozklad.core.order.internal.draft.OrderDrafts;
import ua.vtc.rozklad.core.order.internal.publish.OrderPublication;
import ua.vtc.rozklad.core.shared.domain.ReasonCode;
import ua.vtc.rozklad.core.shared.error.ConflictException;
import ua.vtc.rozklad.core.substitution.fixture.ScheduleFixture;
import ua.vtc.rozklad.core.substitution.internal.absence.AbsenceDto;
import ua.vtc.rozklad.core.substitution.internal.absence.AbsenceRequests;
import ua.vtc.rozklad.core.substitution.internal.absence.AbsenceService;
import ua.vtc.rozklad.core.substitution.internal.change.ChangeCommands;
import ua.vtc.rozklad.core.substitution.internal.change.ChangeDto;
import ua.vtc.rozklad.core.substitution.internal.change.ChangeReplies;
import ua.vtc.rozklad.core.substitution.internal.change.CreateChangeRequest;
import ua.vtc.rozklad.core.substitution.internal.options.DayPlanDto;
import ua.vtc.rozklad.core.substitution.internal.options.LessonOptions;
import ua.vtc.rozklad.core.substitution.internal.options.OptionDto;
import ua.vtc.rozklad.core.substitution.internal.options.TeacherAvailability;
import ua.vtc.rozklad.core.support.CoreIntegrationTest;
import ua.vtc.rozklad.core.support.StatementCounter;
import ua.vtc.rozklad.core.timetable.Lesson;

/**
 * Reading the inputs of the substitute ranking from the database (DOMAIN §7): the group's own pool,
 * lessons freed by open changes, stream siblings, decliners, the manual teacher list, the day plan
 * and the number of SQL statements per request.
 */
@CoreIntegrationTest
class OptionsGatheringIT {

    private static final Logger LOG = LoggerFactory.getLogger(OptionsGatheringIT.class);
    private static final LocalDate MONDAY = LocalDate.of(2026, 10, 19);
    /**
     * Budget of one options request (v2 spec §8). Baseline: v1 ({@code ed08158}) issued 49 statements
     * for the same scenario (measured with the same statistics, 08.11.2026); v2 issues 28.
     */
    private static final int LESSON_BUDGET = 30;

    @Autowired
    private LessonOptions lessonOptions;

    @Autowired
    private TeacherAvailability availability;

    @Autowired
    private ChangeCommands changeCommands;

    @Autowired
    private ChangeReplies replies;

    @Autowired
    private ChangeRepository changes;

    @Autowired
    private AbsenceService absences;

    @Autowired
    private OrderDrafts drafts;

    @Autowired
    private OrderPublication publication;

    @Autowired
    private TransactionTemplate transaction;

    @Autowired
    private EntityManager entityManager;

    @Autowired
    private JdbcTemplate jdbc;

    @Autowired
    private ua.vtc.rozklad.core.support.TestClock clock;

    private ScheduleFixture fixture;
    private Semester semester;
    private StudentGroup ki11;
    private StudentGroup ki12;
    private StudentGroup ki21;
    private Teacher badun;
    private Teacher nepyivoda;
    private Teacher hanza;
    private Teacher ostapiuk;
    private Teacher vernyhora;
    private Teacher krysak;
    private Teacher mozharovska;
    private Discipline math;
    private Discipline physics;
    private Discipline ict;
    private Discipline informatics;
    private Discipline chemistry;
    private Discipline english;
    private Room room12;
    private Room room21;

    @BeforeEach
    void college() {
        fixture = new ScheduleFixture(transaction, entityManager, jdbc);
        semester = fixture.semester();
        ki11 = fixture.group("1КІ1", 1);
        ki12 = fixture.group("1КІ2", 1);
        ki21 = fixture.group("2КІ1", 2);
        badun = fixture.teacher("Бадунь О.І.", "Бадунь");
        nepyivoda = fixture.teacher("Непийвода М.В.", "Непийвода");
        hanza = fixture.teacher("Ганза І.П.", "Ганза");
        ostapiuk = fixture.teacher("Остапюк В.В.", "Остапюк");
        vernyhora = fixture.teacher("Вернигора Н.М.", "Вернигора");
        krysak = fixture.teacher("Крисак Л.В.", "Крисак Л.");
        mozharovska = fixture.teacher("Можаровська Т.П.", "Можаровська");
        math = fixture.discipline("Матем.", "Математика");
        physics = fixture.discipline("Фіз.", "Фізика");
        ict = fixture.discipline("ІКТ", "Інформаційно-комунікаційні технології");
        informatics = fixture.discipline("Інф.", "Інформатика");
        chemistry = fixture.discipline("Хімія", "Хімія");
        english = fixture.discipline("Ін.мова", "Іноземна мова");
        Discipline sport = fixture.discipline("ФВ", "Фізичне виховання");
        room12 = fixture.room("12");
        room21 = fixture.room("21");
        fixture.load(semester, ki11, math, 60, badun);
        fixture.load(semester, ki11, physics, 40, nepyivoda);
        fixture.load(semester, ki11, ict, 40, nepyivoda);
        fixture.load(semester, ki11, informatics, 40, hanza);
        fixture.load(semester, ki11, sport, 40, ostapiuk);
        fixture.load(semester, ki11, chemistry, 40, vernyhora);
        fixture.splitLoad(semester, ki11, english, 40, krysak, mozharovska);
        // сценарії з проханням і відмовою (CONFIRM); відмову в типовому NOTIFY перевіряє окремий тест
        fixture.setting("substitution.approvalMode", "CONFIRM");
    }

    @AfterEach
    void cleanUp() {
        clock.reset();
        fixture.cleanUp();
    }

    /**
     * CONFIRM asks the teacher only while the pair is ahead (DOMAIN §7), and {@link #MONDAY} is in the past:
     * the request is made on the Friday before, the rest of the test runs at the real time.
     */
    private <T> T beforeMonday(java.util.function.Supplier<T> call) {
        clock.stopAt(java.time.LocalDate.of(2026, 10, 16).atTime(10, 0)
                .atZone(ua.vtc.rozklad.core.shared.time.TimeConfig.KYIV).toInstant());
        try {
            return call.get();
        } finally {
            clock.reset();
        }
    }

    /** 1КІ1 pair 2 (Матем., Бадунь); Ганза's own pair 2 is cancelled by an open decision; Остапюк is busy. */
    private Lesson mondayWithAFreedTeacherABusyOneAndADecliner() {
        Lesson target = fixture.lesson(semester, MONDAY, 2, ki11, 0, math, badun, room12);
        fixture.lesson(semester, MONDAY, 1, ki11, 0, physics, nepyivoda, room12);
        Lesson hanzaElsewhere = fixture.lesson(semester, MONDAY, 2, ki21, 0, informatics, hanza, room21);
        fixture.lesson(semester, MONDAY, 2, ki12, 0, informatics, ostapiuk, fixture.room("31"));
        changeCommands.create(new CreateChangeRequest(ChangeKind.CANCEL, MONDAY, 2, null, ki21.getId(), null,
                hanzaElsewhere.getId(), null, null, null, null, ReasonCode.ABSENT, null, null), "admin");
        ChangeDto asked = beforeMonday(() -> changeCommands.create(new CreateChangeRequest(ChangeKind.REPLACE_DISCIPLINE,
                MONDAY, 2, null, ki11.getId(), null, target.getId(), chemistry.getId(), vernyhora.getId(), null, null,
                ReasonCode.MUTUAL, null, null), "admin"));
        assertThat(asked.status()).isEqualTo(ChangeStatus.PENDING_CONFIRMATION);
        beforeMonday(() -> replies.replyFromBot(asked.id(), vernyhora.getId(), ConfirmationDecision.DECLINE,
                "Не можу"));
        return target;
    }

    @Test
    void thePoolIsTheGroupsOwnTeachersWhoAreFreeAndHaveNotDeclined() {
        Lesson target = mondayWithAFreedTeacherABusyOneAndADecliner();

        OptionDto.LessonOptions result = lessonOptions.of(target.getId());

        assertThat(result.options()).extracting(OptionDto::kind).doesNotContain(ChangeKind.REPLACE_TEACHER);
        assertThat(result.options()).filteredOn(option -> option.kind() == ChangeKind.REPLACE_DISCIPLINE)
                .extracting(option -> option.teacher().shortName())
                .containsExactlyInAnyOrder("Непийвода М.В.", "Ганза І.П.");
        assertThat(result.options()).filteredOn(option -> option.kind() == ChangeKind.REPLACE_DISCIPLINE
                        && option.teacher().id().equals(nepyivoda.getId())).singleElement()
                .satisfies(option -> assertThat(option.reasons()).anyMatch(reason -> reason.startsWith("Також веде: ")));
        assertThat(result.declined()).singleElement()
                .satisfies(declined -> assertThat(declined.teacher().id()).isEqualTo(vernyhora.getId()));
        assertThat(result.past()).isTrue();
        assertThat(result.options()).noneMatch(OptionDto::recommended);
    }

    /** NOTIFY (the default): «Не можу» on an assigned cover also takes the teacher out of the pool (H6). */
    @Test
    void aTeacherWhoSaidHeCannotInNotifyModeIsListedAsDeclined() {
        fixture.setting("substitution.approvalMode", "NOTIFY");
        Lesson target = fixture.lesson(semester, MONDAY, 2, ki11, 0, math, badun, room12);
        ChangeDto assigned = changeCommands.create(new CreateChangeRequest(ChangeKind.REPLACE_DISCIPLINE, MONDAY, 2,
                null, ki11.getId(), null, target.getId(), chemistry.getId(), vernyhora.getId(), null, null,
                ReasonCode.MUTUAL, null, null), "admin");
        assertThat(assigned.status()).isEqualTo(ChangeStatus.CONFIRMED);

        beforeMonday(() -> replies.replyFromBot(assigned.id(), vernyhora.getId(), ConfirmationDecision.DECLINE,
                "Не можу"));

        OptionDto.LessonOptions result = lessonOptions.of(target.getId());
        assertThat(result.declined()).singleElement()
                .satisfies(declined -> assertThat(declined.teacher().id()).isEqualTo(vernyhora.getId()));
        assertThat(result.options()).noneMatch(option -> option.teacher() != null
                && option.teacher().id().equals(vernyhora.getId()));
    }

    /** A teacher whose own lesson an open decision takes away is free for a new one (also when creating it). */
    @Test
    void aFreedTeacherCanBeAssigned() {
        Lesson target = mondayWithAFreedTeacherABusyOneAndADecliner();

        ChangeDto change = beforeMonday(() -> changeCommands.create(new CreateChangeRequest(ChangeKind.REPLACE_DISCIPLINE,
                MONDAY, 2, null, ki11.getId(), null, target.getId(), informatics.getId(), hanza.getId(), null, null,
                ReasonCode.MUTUAL, null, null), "admin"));

        assertThat(change.status()).isEqualTo(ChangeStatus.PENDING_CONFIRMATION);
    }

    @Test
    void aSubgroupLessonTakesOnlyItsSubgroupsTeachersAndMayMergeWithTheOtherSubgroup() {
        fixture.splitLoad(semester, ki11, informatics, 40, hanza, vernyhora);
        Lesson target = fixture.lesson(semester, MONDAY, 3, ki11, 1, english, krysak, room12);
        Lesson partner = fixture.lesson(semester, MONDAY, 3, ki11, 2, english, mozharovska, room21);

        List<OptionDto> options = lessonOptions.of(target.getId()).options();

        assertThat(options).filteredOn(option -> option.kind() == ChangeKind.REPLACE_DISCIPLINE)
                .extracting(option -> option.teacher().id()).containsExactly(hanza.getId());
        assertThat(options).filteredOn(option -> option.kind() == ChangeKind.MERGE_SUBGROUPS).singleElement()
                .satisfies(merge -> {
                    assertThat(merge.teacher().id()).isEqualTo(mozharovska.getId());
                    assertThat(merge.swapLesson().id()).isEqualTo(partner.getId());
                    assertThat(merge.suggestedRoom().name()).isEqualTo("21");
                });
    }

    /** H5: an assignment in the target's own stream does not make the teacher busy; one class, one substitute. */
    @Test
    void aStreamSiblingDoesNotMakeTheTeacherBusy() {
        fixture.load(semester, ki12, physics, 40, nepyivoda);
        fixture.load(semester, ki12, math, 60, badun);
        UUID stream = UUID.randomUUID();
        Lesson first = fixture.streamLesson(semester, MONDAY, 4, ki11, math, badun, room12, stream);
        Lesson second = fixture.streamLesson(semester, MONDAY, 4, ki12, math, badun, room12, stream);
        changeCommands.create(new CreateChangeRequest(ChangeKind.REPLACE_DISCIPLINE, MONDAY, 4, null, ki12.getId(),
                null, second.getId(), physics.getId(), nepyivoda.getId(), null, null, ReasonCode.MUTUAL, null, null),
                "admin");

        assertThat(lessonOptions.of(first.getId()).options())
                .anyMatch(option -> option.kind() == ChangeKind.REPLACE_DISCIPLINE
                        && option.teacher().id().equals(nepyivoda.getId()));
        ChangeDto together = beforeMonday(() -> changeCommands.create(new CreateChangeRequest(
                ChangeKind.REPLACE_DISCIPLINE, MONDAY, 4, null, ki11.getId(), null, first.getId(), physics.getId(),
                nepyivoda.getId(), null, null, ReasonCode.MUTUAL, null, null), "admin"));
        assertThat(together.status()).isEqualTo(ChangeStatus.PENDING_CONFIRMATION);
    }

    @Test
    void manualTeacherListShowsEveryonesStateFreeFirst() {
        Lesson target = mondayWithAFreedTeacherABusyOneAndADecliner();
        absences.report(mozharovska.getId(), new AbsenceRequests.AbsenceData(MONDAY, MONDAY, null,
                AbsenceReasonCategory.SICK_LEAVE, null), AbsenceSource.ADMIN, "admin");
        fixture.preference(nepyivoda, semester, MONDAY, 2, PreferenceKind.UNAVAILABLE);

        List<TeacherAvailability.Item> items = availability.of(target.getId(), null);

        assertThat(items).extracting(item -> item.teacher().shortName(), TeacherAvailability.Item::status)
                .startsWith(org.assertj.core.groups.Tuple.tuple("Ганза І.П.", TeacherAvailability.Status.FREE))
                .contains(
                        org.assertj.core.groups.Tuple.tuple("Остапюк В.В.", TeacherAvailability.Status.BUSY),
                        org.assertj.core.groups.Tuple.tuple("Вернигора Н.М.", TeacherAvailability.Status.DECLINED),
                        org.assertj.core.groups.Tuple.tuple("Можаровська Т.П.", TeacherAvailability.Status.ABSENT),
                        org.assertj.core.groups.Tuple.tuple("Непийвода М.В.", TeacherAvailability.Status.UNAVAILABLE));
        assertThat(items).noneMatch(item -> item.teacher().id().equals(badun.getId()));
        assertThat(items).filteredOn(item -> item.status() == TeacherAvailability.Status.BUSY)
                .extracting(TeacherAvailability.Item::detail).containsExactly("2 пара, 1КІ2");
        assertThat(items).filteredOn(item -> item.status() == TeacherAvailability.Status.DECLINED).singleElement()
                .satisfies(item -> assertThat(item.detail()).matches("\\d{2}:\\d{2}"));
        assertThat(availability.of(target.getId(), "непий")).extracting(item -> item.teacher().id())
                .containsExactly(nepyivoda.getId());
        // Ганзина пара 2 скасована відкритим рішенням: цього дня (не сьогодні) інших пар у нього немає
        assertThat(items).filteredOn(item -> item.teacher().id().equals(hanza.getId())).singleElement()
                .extracting(TeacherAvailability.Item::detail).isEqualTo("Цього дня пар немає");
    }

    /**
     * «Повернути пару»: the pair a published order took away may go back to its own teacher, so the list of a
     * cancelled lesson has him too, with his real state.
     */
    @Test
    void aCancelledLessonsOwnTeacherIsOfferedWithHisRealState() {
        Lesson target = fixture.lesson(semester, MONDAY, 2, ki11, 0, math, badun, room12);
        fixture.lesson(semester, MONDAY, 4, ki21, 0, math, badun, room21);
        assertThat(availability.of(target.getId(), "Бадунь")).as("a kept lesson is his already").isEmpty();

        jdbc.update("update lesson set status = 'CANCELLED' where id = ?", target.getId());
        assertThat(availability.of(target.getId(), "Бадунь")).singleElement().satisfies(item -> {
            assertThat(item.status()).isEqualTo(TeacherAvailability.Status.FREE);
            assertThat(item.detail()).isEqualTo("Цього дня має 4-ту пару");
            assertThat(item.relation()).isEqualTo(TeacherAvailability.Relation.GROUP);
        });

        absences.report(badun.getId(), new AbsenceRequests.AbsenceData(MONDAY, MONDAY, List.of(2),
                AbsenceReasonCategory.SICK_LEAVE, null), AbsenceSource.ADMIN, "admin");
        assertThat(availability.of(target.getId(), "Бадунь")).singleElement()
                .satisfies(item -> assertThat(item.status()).isEqualTo(TeacherAvailability.Status.ABSENT));
    }

    /**
     * A free teacher's {@code detail} names his other pairs that day: kept lessons and open assignments,
     * without a lesson an open decision takes away; «Сьогодні» only when the lesson is today.
     */
    @Test
    void aFreeTeachersDetailNamesHisOtherPairsThatDay() {
        Lesson target = fixture.lesson(semester, MONDAY, 2, ki11, 0, math, badun, room12);
        fixture.lesson(semester, MONDAY, 1, ki21, 0, informatics, hanza, room21);
        fixture.lesson(semester, MONDAY, 4, ki21, 0, informatics, hanza, room21);
        fixture.lesson(semester, MONDAY, 6, ki21, 0, informatics, hanza, room21);
        fixture.lesson(semester, MONDAY, 3, ki12, 0, informatics, krysak, fixture.room("31"));
        Lesson ostapiuksOwn = fixture.lesson(semester, MONDAY, 5, ki12, 0, informatics, ostapiuk, fixture.room("32"));
        Lesson ki21Seventh = fixture.lesson(semester, MONDAY, 7, ki21, 0, chemistry, mozharovska, room21);
        beforeMonday(() -> {
            changeCommands.create(new CreateChangeRequest(ChangeKind.CANCEL, MONDAY, 5, null, ki12.getId(), null,
                    ostapiuksOwn.getId(), null, null, null, null, ReasonCode.ABSENT, null, null), "admin");
            return changeCommands.create(new CreateChangeRequest(ChangeKind.REPLACE_TEACHER, MONDAY, 7, null,
                    ki21.getId(), null, ki21Seventh.getId(), null, nepyivoda.getId(), null, null, ReasonCode.ABSENT,
                    null, null), "admin");
        });

        Map<String, String> byName = new HashMap<>();
        java.util.function.Consumer<List<TeacherAvailability.Item>> collect = list -> list.stream()
                .filter(item -> item.status() == TeacherAvailability.Status.FREE)
                .forEach(item -> byName.put(item.teacher().shortName(), item.detail()));

        collect.accept(availability.of(target.getId(), null));
        assertThat(byName).containsEntry("Ганза І.П.", "Цього дня має 1, 4 і 6 пари")
                .containsEntry("Крисак Л.В.", "Цього дня має 3-тю пару")
                .containsEntry("Непийвода М.В.", "Цього дня має 7-му пару")
                .containsEntry("Остапюк В.В.", "Цього дня пар немає");

        clock.stopAt(MONDAY.atTime(8, 0).atZone(ua.vtc.rozklad.core.shared.time.TimeConfig.KYIV).toInstant());
        byName.clear();
        collect.accept(availability.of(target.getId(), null));
        assertThat(byName).containsEntry("Ганза І.П.", "Сьогодні має 1, 4 і 6 пари")
                .containsEntry("Остапюк В.В.", "Сьогодні пар немає");
    }

    /**
     * An open BLOCK takes away every lesson of the group (cohort) at its pairs, as in the ranked options:
     * their teachers are free there and those pairs are not named in their day.
     */
    @Test
    void anOpenBlockFreesTheGroupsLessonsInTheManualList() {
        Lesson target = fixture.lesson(semester, MONDAY, 2, ki11, 0, math, badun, room12);
        Room room31 = fixture.room("31");
        fixture.lesson(semester, MONDAY, 2, ki12, 0, informatics, ostapiuk, room31);
        fixture.lesson(semester, MONDAY, 3, ki12, 0, informatics, krysak, room31);
        fixture.lesson(semester, MONDAY, 5, ki12, 0, informatics, hanza, room31);
        beforeMonday(() -> changeCommands.create(new CreateChangeRequest(ChangeKind.BLOCK, MONDAY, 2, 3, ki12.getId(),
                0, null, chemistry.getId(), vernyhora.getId(), room21.getId(), null, ReasonCode.OTHER,
                "Навчальні збори", null), "admin"));

        Map<String, TeacherAvailability.Item> byName = new HashMap<>();
        availability.of(target.getId(), null).forEach(item -> byName.put(item.teacher().shortName(), item));

        assertThat(byName.get("Остапюк В.В.")).extracting(TeacherAvailability.Item::status,
                TeacherAvailability.Item::detail).containsExactly(TeacherAvailability.Status.FREE, "Цього дня пар немає");
        assertThat(byName.get("Крисак Л.В.")).extracting(TeacherAvailability.Item::status,
                TeacherAvailability.Item::detail).containsExactly(TeacherAvailability.Status.FREE, "Цього дня пар немає");
        assertThat(byName.get("Ганза І.П.").detail()).isEqualTo("Цього дня має 5-ту пару");
        assertThat(byName.get("Вернигора Н.М.")).extracting(TeacherAvailability.Item::status,
                TeacherAvailability.Item::detail).containsExactly(TeacherAvailability.Status.BUSY, "2 пара, 1КІ2");
    }

    /**
     * A teacher shown free because an open BLOCK takes his group's lesson can really be assigned: the conflict
     * check of the new change reads the same freed lessons. The block's own teacher and the cohort it does not
     * cover stay busy.
     */
    @Test
    void aTeacherFreedByAnOpenBlockCanBeAssigned() {
        Lesson target = fixture.lesson(semester, MONDAY, 2, ki11, 0, math, badun, room12);
        Room room31 = fixture.room("31");
        fixture.lesson(semester, MONDAY, 2, ki12, 1, informatics, hanza, room31);
        fixture.lesson(semester, MONDAY, 2, ki12, 2, physics, nepyivoda, fixture.room("32"));
        beforeMonday(() -> changeCommands.create(new CreateChangeRequest(ChangeKind.BLOCK, MONDAY, 1, 4, ki12.getId(),
                1, null, chemistry.getId(), vernyhora.getId(), room21.getId(), null, ReasonCode.OTHER,
                "Навчальні збори", null), "admin"));
        assertThat(availability.of(target.getId(), "Ганза")).singleElement()
                .satisfies(item -> assertThat(item.status()).isEqualTo(TeacherAvailability.Status.FREE));

        assertThatThrownBy(() -> assign(target, chemistry, vernyhora)).isInstanceOf(ConflictException.class);
        assertThatThrownBy(() -> assign(target, physics, nepyivoda)).as("subgroup 2 keeps its lesson")
                .isInstanceOf(ConflictException.class);
        assertThat(assign(target, informatics, hanza).status()).isEqualTo(ChangeStatus.PENDING_CONFIRMATION);
    }

    /**
     * An open split promises the room of its second subgroup too: it is not suggested for another lesson of the
     * pair, as the change that takes it would be refused.
     */
    @Test
    void aRoomPromisedToTheSecondHalfOfASplitIsNotSuggested() {
        fixture.templateLesson(fixture.publishedVersion(semester), 3, 1, ki11, chemistry, vernyhora, room21);
        Lesson target = fixture.lesson(semester, MONDAY, 2, ki11, 0, math, badun, room12);
        assertThat(suggestedRoomOf(vernyhora, target)).isEqualTo("21");
        Lesson whole = fixture.lesson(semester, MONDAY, 2, ki12, 0, informatics, ostapiuk, fixture.room("31"));
        // 1КІ2 ділиться на підгрупи (іншого дня)
        fixture.lesson(semester, MONDAY.plusDays(1), 1, ki12, 1, english, krysak, room12);
        fixture.lesson(semester, MONDAY.plusDays(1), 1, ki12, 2, english, mozharovska, room21);

        changeCommands.create(new CreateChangeRequest(ChangeKind.REPLACE_DISCIPLINE, MONDAY, 2, null, ki12.getId(),
                null, whole.getId(), english.getId(), krysak.getId(), null, null, ReasonCode.MUTUAL, null, null,
                mozharovska.getId(), room21.getId()), "admin");

        assertThat(suggestedRoomOf(vernyhora, target)).isNotEqualTo("21");
        assertThatThrownBy(() -> changeCommands.create(new CreateChangeRequest(ChangeKind.REPLACE_DISCIPLINE, MONDAY,
                2, null, ki11.getId(), null, target.getId(), chemistry.getId(), vernyhora.getId(), room21.getId(),
                null, ReasonCode.MUTUAL, null, null), "admin")).isInstanceOf(ConflictException.class);
    }

    private ChangeDto assign(Lesson lesson, Discipline discipline, Teacher teacher) {
        return beforeMonday(() -> changeCommands.create(new CreateChangeRequest(ChangeKind.REPLACE_DISCIPLINE,
                lesson.getDate(), lesson.getPairNumber(), null, lesson.getGroupId(), null, lesson.getId(),
                discipline.getId(), teacher.getId(), null, null, ReasonCode.MUTUAL, null, null), "admin"));
    }

    /** Name of the room the option with this teacher suggests, {@code null} without one. */
    private String suggestedRoomOf(Teacher teacher, Lesson lesson) {
        OptionDto option = lessonOptions.of(lesson.getId()).options().stream()
                .filter(found -> found.kind() == ChangeKind.REPLACE_DISCIPLINE
                        && found.teacher().id().equals(teacher.getId()))
                .findFirst().orElseThrow();
        return option.suggestedRoom() == null ? null : option.suggestedRoom().name();
    }

    /**
     * The manual list follows the college rule (DOMAIN §7): the group's own teachers first (with what they
     * teach it), then teachers of the lesson's discipline in other groups, then everyone else; free first
     * inside each block, then alphabetical.
     */
    @Test
    void manualTeacherListPutsTheGroupsTeachersFirstThenTheDisciplinesThenTheRest() {
        Lesson target = fixture.lesson(semester, MONDAY, 2, ki11, 0, math, badun, room12);
        fixture.lesson(semester, MONDAY, 2, ki12, 0, informatics, ostapiuk, fixture.room("31"));
        Teacher andrukh = fixture.teacher("Андрух А.А.", "Андрух");
        fixture.load(semester, ki12, math, 60, andrukh);
        Teacher abramov = fixture.teacher("Абрамов Б.Б.", "Абрамов");

        List<TeacherAvailability.Item> items = availability.of(target.getId(), null);

        assertThat(items).extracting(TeacherAvailability.Item::relation)
                .isSortedAccordingTo(java.util.Comparator.naturalOrder());
        assertThat(items).filteredOn(item -> item.relation() == TeacherAvailability.Relation.GROUP)
                .extracting(item -> item.teacher().shortName(), TeacherAvailability.Item::status,
                        TeacherAvailability.Item::notOfferedReason)
                .containsExactly(
                        org.assertj.core.groups.Tuple.tuple("Вернигора Н.М.", TeacherAvailability.Status.FREE, null),
                        org.assertj.core.groups.Tuple.tuple("Ганза І.П.", TeacherAvailability.Status.FREE, null),
                        org.assertj.core.groups.Tuple.tuple("Крисак Л.В.", TeacherAvailability.Status.FREE,
                                TeacherAvailability.NotOfferedReason.SUBGROUPS_ONLY),
                        org.assertj.core.groups.Tuple.tuple("Можаровська Т.П.", TeacherAvailability.Status.FREE,
                                TeacherAvailability.NotOfferedReason.SUBGROUPS_ONLY),
                        org.assertj.core.groups.Tuple.tuple("Непийвода М.В.", TeacherAvailability.Status.FREE, null),
                        org.assertj.core.groups.Tuple.tuple("Остапюк В.В.", TeacherAvailability.Status.BUSY, null));
        assertThat(items).filteredOn(item -> item.relation() == TeacherAvailability.Relation.SAME_DISCIPLINE)
                .extracting(item -> item.teacher().id()).containsExactly(andrukh.getId());
        assertThat(items).extracting(item -> item.teacher().id())
                .containsSubsequence(hanza.getId(), ostapiuk.getId(), andrukh.getId(), abramov.getId());
        assertThat(items).filteredOn(item -> item.teacher().id().equals(abramov.getId())).singleElement()
                .satisfies(item -> {
                    assertThat(item.relation()).isEqualTo(TeacherAvailability.Relation.OTHER);
                    assertThat(item.groupDisciplines()).isEmpty();
                });
        assertThat(items).filteredOn(item -> item.teacher().id().equals(nepyivoda.getId())).singleElement()
                .satisfies(item -> assertThat(item.groupDisciplines())
                        .extracting(ua.vtc.rozklad.core.catalog.DisciplineRef::shortName)
                        .containsExactly("ІКТ", "Фіз."));
        assertThat(items).filteredOn(item -> item.teacher().id().equals(andrukh.getId())).singleElement()
                .satisfies(item -> assertThat(item.groupDisciplines()).isEmpty());

        Lesson taughtByAnother = fixture.lesson(semester, MONDAY, 5, ki11, 0, math, andrukh, room12);
        assertThat(availability.of(taughtByAnother.getId(), null))
                .filteredOn(item -> item.teacher().id().equals(badun.getId())).singleElement()
                .satisfies(item -> {
                    assertThat(item.relation()).isEqualTo(TeacherAvailability.Relation.GROUP);
                    assertThat(item.groupDisciplines()).extracting(ua.vtc.rozklad.core.catalog.DisciplineRef::id)
                            .containsExactly(math.getId());
                    assertThat(item.notOfferedReason())
                            .isEqualTo(TeacherAvailability.NotOfferedReason.ONLY_THIS_DISCIPLINE);
                });
    }

    /**
     * A subgroup lesson: GROUP is its cohort (unsplit items and the same subgroup of split ones); a free
     * GROUP teacher without a reason is exactly a teacher the ranking offers.
     */
    @Test
    void manualTeacherListOfASubgroupLessonKnowsItsCohort() {
        fixture.splitLoad(semester, ki11, informatics, 40, hanza, vernyhora);
        Lesson target = fixture.lesson(semester, MONDAY, 3, ki11, 1, english, krysak, room12);

        List<TeacherAvailability.Item> items = availability.of(target.getId(), null);

        assertThat(items).extracting(TeacherAvailability.Item::relation)
                .isSortedAccordingTo(java.util.Comparator.naturalOrder());
        assertThat(items).filteredOn(item -> item.teacher().id().equals(mozharovska.getId())).singleElement()
                .extracting(TeacherAvailability.Item::relation).isEqualTo(TeacherAvailability.Relation.SAME_DISCIPLINE);
        assertThat(items).filteredOn(item -> item.teacher().id().equals(vernyhora.getId())).singleElement()
                .satisfies(item -> {
                    assertThat(item.relation()).isEqualTo(TeacherAvailability.Relation.GROUP);
                    assertThat(item.groupDisciplines()).extracting(ua.vtc.rozklad.core.catalog.DisciplineRef::shortName)
                            .containsExactly("Хімія");
                    assertThat(item.notOfferedReason())
                            .isEqualTo(TeacherAvailability.NotOfferedReason.WHOLE_GROUP_ONLY);
                });
        assertThat(items).filteredOn(item -> item.teacher().id().equals(hanza.getId())).singleElement()
                .satisfies(item -> assertThat(item.groupDisciplines())
                        .extracting(ua.vtc.rozklad.core.catalog.DisciplineRef::shortName).containsExactly("Інф."));
        List<UUID> offered = lessonOptions.of(target.getId()).options().stream()
                .filter(option -> option.kind() == ChangeKind.REPLACE_DISCIPLINE)
                .map(option -> option.teacher().id())
                .toList();
        assertThat(items).filteredOn(item -> item.relation() == TeacherAvailability.Relation.GROUP
                        && item.status() == TeacherAvailability.Status.FREE && item.notOfferedReason() == null)
                .extracting(item -> item.teacher().id()).containsExactlyInAnyOrderElementsOf(offered);
    }

    /**
     * {@code cohortDisciplineIds} names, per GROUP teacher, the disciplines that keep the cohort rule H2:
     * the dialog defaults only to one of them, so a split discipline never silently covers a whole-group
     * pair (and an unsplit one never covers one subgroup).
     */
    @Test
    void manualTeacherListSaysWhichOwnDisciplinesFitTheCohort() {
        Discipline algorithms = fixture.discipline("Алг.", "Алгоритми");
        fixture.splitLoad(semester, ki11, algorithms, 40, hanza, vernyhora);
        Lesson whole = fixture.lesson(semester, MONDAY, 2, ki11, 0, math, badun, room12);

        List<TeacherAvailability.Item> wholeItems = availability.of(whole.getId(), null);

        assertThat(wholeItems).filteredOn(item -> item.teacher().id().equals(hanza.getId())).singleElement()
                .satisfies(item -> {
                    assertThat(item.groupDisciplines()).extracting(ua.vtc.rozklad.core.catalog.DisciplineRef::id)
                            .containsExactly(algorithms.getId(), informatics.getId());
                    assertThat(item.cohortDisciplineIds()).containsExactly(informatics.getId());
                    assertThat(item.notOfferedReason()).isNull();
                });
        assertThat(wholeItems).filteredOn(item -> item.teacher().id().equals(krysak.getId())).singleElement()
                .satisfies(item -> {
                    assertThat(item.cohortDisciplineIds()).isEmpty();
                    assertThat(item.notOfferedReason()).isEqualTo(TeacherAvailability.NotOfferedReason.SUBGROUPS_ONLY);
                });
        assertThat(wholeItems).filteredOn(item -> item.relation() != TeacherAvailability.Relation.GROUP)
                .allSatisfy(item -> assertThat(item.cohortDisciplineIds()).isEmpty());

        Lesson subgroup = fixture.lesson(semester, MONDAY, 3, ki11, 1, english, krysak, room12);
        List<TeacherAvailability.Item> subgroupItems = availability.of(subgroup.getId(), null);

        assertThat(subgroupItems).filteredOn(item -> item.teacher().id().equals(hanza.getId())).singleElement()
                .satisfies(item -> assertThat(item.cohortDisciplineIds()).containsExactly(algorithms.getId()));
        assertThat(subgroupItems).filteredOn(item -> item.teacher().id().equals(vernyhora.getId())).singleElement()
                .satisfies(item -> {
                    assertThat(item.groupDisciplines()).extracting(ua.vtc.rozklad.core.catalog.DisciplineRef::id)
                            .containsExactly(chemistry.getId());
                    assertThat(item.cohortDisciplineIds()).isEmpty();
                    assertThat(item.notOfferedReason())
                            .isEqualTo(TeacherAvailability.NotOfferedReason.WHOLE_GROUP_ONLY);
                });
    }

    /** The day plan proposes and creates nothing; a past lesson gets no proposal. */
    @Test
    void dayPlanProposesWithoutCreatingAnything() {
        LocalDate day = nextWeekday(LocalDate.now(clock).plusDays(7));
        assumeThat(day).as("the fixture semester must still be ahead").isBefore(ScheduleFixture.SEMESTER_END);
        fixture.lesson(semester, day, 2, ki11, 0, math, badun, room12);
        fixture.lesson(semester, day, 4, ki11, 0, math, badun, room12);
        AbsenceDto absence = absences.report(badun.getId(), new AbsenceRequests.AbsenceData(day, day, null,
                AbsenceReasonCategory.SICK_LEAVE, null), AbsenceSource.ADMIN, "admin");
        long before = changes.count();

        DayPlanDto plan = lessonOptions.plan(absence.id(), day);

        assertThat(plan.lessons()).extracting(item -> item.lesson().pair()).containsExactly(2, 4);
        assertThat(plan.lessons()).allSatisfy(item -> {
            assertThat(item.past()).isFalse();
            assertThat(item.proposedIndex()).isNotNull();
            assertThat(item.options().get(item.proposedIndex()).kind()).isEqualTo(ChangeKind.REPLACE_DISCIPLINE);
        });
        assertThat(changes.count()).isEqualTo(before);
    }

    @Test
    void aPastDayPlanHasNoProposals() {
        fixture.lesson(semester, MONDAY, 2, ki11, 0, math, badun, room12);
        AbsenceDto absence = absences.report(badun.getId(), new AbsenceRequests.AbsenceData(MONDAY, MONDAY, null,
                AbsenceReasonCategory.SICK_LEAVE, null), AbsenceSource.ADMIN, "admin");

        assertThat(lessonOptions.plan(absence.id(), null).lessons()).singleElement().satisfies(item -> {
            assertThat(item.past()).isTrue();
            assertThat(item.proposedIndex()).isNull();
        });
    }

    /**
     * Statement budget (v2 spec §8): one options request ≤ 30 statements, a day plan ≤ 15 + 8 per
     * affected group. Hibernate counts the JPA statements; the lesson views are read with one
     * JdbcClient query that it does not see.
     */
    @Test
    void readsTheDayWithABoundedNumberOfStatements() {
        Lesson target = mondayWithAFreedTeacherABusyOneAndADecliner();
        fixture.lesson(semester, MONDAY, 3, ki12, 0, math, badun, room12);
        fixture.load(semester, ki12, physics, 40, nepyivoda);
        AbsenceDto absence = absences.report(badun.getId(), new AbsenceRequests.AbsenceData(MONDAY, MONDAY, null,
                AbsenceReasonCategory.SICK_LEAVE, null), AbsenceSource.ADMIN, "admin");

        long perLesson = statements(() -> lessonOptions.of(target.getId()));
        long dayPlan = statements(() -> lessonOptions.plan(absence.id(), MONDAY));
        long availabilityList = statements(() -> availability.of(target.getId(), null));

        LOG.info("statements: options={}, day plan (2 groups)={}, teacher availability={}", perLesson, dayPlan,
                availabilityList);
        assertThat(perLesson).isLessThanOrEqualTo(LESSON_BUDGET);
        assertThat(dayPlan).isLessThanOrEqualTo(15 + 8 * 2);
        assertThat(availabilityList).isLessThanOrEqualTo(15);
    }

    /**
     * Ганза took a pair of 1КІ2 a week before; the block of a correction then took it over, so she did not lead it and
     * it is no burden in the ranking. It is found with the statements the request already needs.
     */
    @Test
    void aCoverABlockTookOverIsNoBurden() {
        LocalDate weekBefore = MONDAY.minusWeeks(1);
        Lesson target = fixture.lesson(semester, MONDAY, 2, ki11, 0, math, badun, room12);
        Lesson covered = fixture.lesson(semester, weekBefore, 2, ki12, 0, informatics, ostapiuk, room21);
        changeCommands.create(new CreateChangeRequest(ChangeKind.REPLACE_TEACHER, weekBefore, 2, null, ki12.getId(),
                null, covered.getId(), null, hanza.getId(), null, null, ReasonCode.ABSENT, null, null), "admin");
        publication.publish(drafts.draftFor(weekBefore).id(), "admin");
        assertThat(reasonsOf(hanza, target)).contains("1 заміна за 6 тижнів");
        long before = statements(() -> lessonOptions.of(target.getId()));

        changeCommands.create(new CreateChangeRequest(ChangeKind.BLOCK, weekBefore, 1, 3, ki12.getId(), 0, null,
                chemistry.getId(), vernyhora.getId(), room12.getId(), null, ReasonCode.OTHER, "Навчальні збори", null),
                "admin");
        publication.publish(drafts.draftFor(weekBefore).id(), "admin");

        assertThat(reasonsOf(hanza, target)).noneMatch(reason -> reason.endsWith("за 6 тижнів"));
        assertThat(statements(() -> lessonOptions.of(target.getId()))).isLessThanOrEqualTo(before);
    }

    /** Chips of the option with this teacher. */
    private List<String> reasonsOf(Teacher teacher, Lesson lesson) {
        return lessonOptions.of(lesson.getId()).options().stream()
                .filter(option -> option.kind() == ChangeKind.REPLACE_DISCIPLINE
                        && option.teacher().id().equals(teacher.getId()))
                .findFirst().orElseThrow().reasons();
    }

    /** Statements of this thread only: a scheduled job running meanwhile must not count (StatementCounter). */
    private long statements(Supplier<?> call) {
        return StatementCounter.count(call);
    }

    private static LocalDate nextWeekday(LocalDate date) {
        LocalDate day = date;
        while (day.getDayOfWeek() == DayOfWeek.SATURDAY || day.getDayOfWeek() == DayOfWeek.SUNDAY) {
            day = day.plusDays(1);
        }
        return day;
    }
}
