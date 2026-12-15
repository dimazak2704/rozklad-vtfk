package ua.vtc.rozklad.core.order;

import static org.assertj.core.api.Assertions.assertThat;

import jakarta.persistence.EntityManager;
import java.time.LocalDate;
import java.util.Arrays;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.client.RestTestClient;
import org.springframework.transaction.support.TransactionTemplate;
import ua.vtc.rozklad.contracts.ChangeKind;
import ua.vtc.rozklad.contracts.ChangeStatus;
import ua.vtc.rozklad.core.accounting.AccountingQueries;
import ua.vtc.rozklad.core.calendar.Semester;
import ua.vtc.rozklad.core.catalog.Discipline;
import ua.vtc.rozklad.core.catalog.Room;
import ua.vtc.rozklad.core.catalog.StudentGroup;
import ua.vtc.rozklad.core.catalog.Teacher;
import ua.vtc.rozklad.core.order.internal.draft.OrderDrafts;
import ua.vtc.rozklad.core.order.internal.publish.OrderPublication;
import ua.vtc.rozklad.core.shared.domain.ReasonCode;
import ua.vtc.rozklad.core.shared.time.TimeConfig;
import ua.vtc.rozklad.core.substitution.ChangeRepository;
import ua.vtc.rozklad.core.substitution.fixture.ScheduleFixture;
import ua.vtc.rozklad.core.substitution.internal.change.ChangeCommands;
import ua.vtc.rozklad.core.substitution.internal.change.ChangeDto;
import ua.vtc.rozklad.core.substitution.internal.change.CreateChangeRequest;
import ua.vtc.rozklad.core.support.CoreIntegrationTest;
import ua.vtc.rozklad.core.support.TestClock;
import ua.vtc.rozklad.core.timetable.Lesson;
import ua.vtc.rozklad.core.timetable.LessonOrigin;
import ua.vtc.rozklad.core.timetable.LessonRepository;

/**
 * «Вичит.» lasts until the end of the semester (DOMAIN §7): publishing a DISCIPLINE_FINISHED change cancels the
 * later timetable lessons of the group's discipline (a whole-group finish every cohort, a subgroup's only its own),
 * leaves other disciplines, other groups and lessons with their own decision alone, and an extra pair of the
 * discipline still takes place afterwards.
 */
@CoreIntegrationTest
class DisciplineFinishedIT {

    private static final LocalDate MONDAY = LocalDate.of(2026, 10, 19);
    private static final LocalDate NEXT_MONDAY = MONDAY.plusWeeks(1);
    private static final LocalDate NEXT_WEDNESDAY = NEXT_MONDAY.plusDays(2);
    private static final LocalDate MONDAY_AFTER = MONDAY.plusWeeks(2);

    @Autowired
    private ChangeCommands changeCommands;

    @Autowired
    private OrderDrafts drafts;

    @Autowired
    private OrderPublication publication;

    @Autowired
    private ChangeRepository changes;

    @Autowired
    private LessonRepository lessons;

    @Autowired
    private AccountingQueries accounting;

    @Autowired
    private TransactionTemplate transaction;

    @Autowired
    private EntityManager entityManager;

    @Autowired
    private JdbcTemplate jdbc;

    @Autowired
    private RestTestClient client;

    @Autowired
    private TestClock clock;

    private ScheduleFixture fixture;
    private Semester semester;
    private StudentGroup ki41;
    private StudentGroup ki42;
    private Teacher krentsin;
    private Teacher nepyivoda;
    private Teacher hanza;
    private Teacher krysak;
    private Teacher mozharovska;
    private Discipline stp;
    private Discipline ndks;
    private Discipline english;
    private Room room6;
    private Room room110;
    private Room room12;

    @BeforeEach
    void collegeWeeks() {
        fixture = new ScheduleFixture(transaction, entityManager, jdbc);
        semester = fixture.semester();
        ki41 = fixture.group("4КІ1", 4);
        ki42 = fixture.group("4КІ2", 4);
        krentsin = fixture.teacher("Кренцін М.Д.", "Кренцін");
        nepyivoda = fixture.teacher("Непийвода М.В.", "Непийвода");
        hanza = fixture.teacher("Ганза І.П.", "Ганза");
        krysak = fixture.teacher("Крисак Л.В.", "Крисак Л.");
        mozharovska = fixture.teacher("Можаровська І.В.", "Можаровська");
        stp = fixture.discipline("СТП", "Сучасні технології проєктування");
        ndks = fixture.discipline("НДКС", "Надійність, діагностика та експлуатація комп'ютерних систем і мереж");
        english = fixture.discipline("Ін. мова", "Іноземна мова");
        room6 = fixture.room("6");
        room110 = fixture.room("110");
        room12 = fixture.room("12");
        fixture.setting("substitution.approvalMode", "AUTO");
        // усі пари тестів ще попереду: облік рахує їх у «залишилось»
        clock.stopAt(MONDAY.atTime(7, 0).atZone(TimeConfig.KYIV).toInstant());
    }

    @AfterEach
    void cleanUp() {
        clock.reset();
        fixture.cleanUp();
    }

    @Test
    void wholeGroupFinishCancelsEveryLaterLessonOfTheDisciplineAndNothingElse() {
        fixture.load(semester, ki41, stp, 40, krentsin);
        Lesson finishing = fixture.lesson(semester, MONDAY, 2, ki41, 0, stp, krentsin, room6);
        Lesson sameDay = fixture.lesson(semester, MONDAY, 4, ki41, 0, stp, krentsin, room6);
        Lesson nextWeek = fixture.lesson(semester, NEXT_MONDAY, 2, ki41, 0, stp, krentsin, room6);
        Lesson lab = fixture.lesson(semester, NEXT_MONDAY, 3, ki41, 1, stp, hanza, room12);
        Lesson wednesday = fixture.lesson(semester, NEXT_WEDNESDAY, 1, ki41, 0, stp, krentsin, room6);
        Lesson weekAfter = fixture.lesson(semester, MONDAY_AFTER, 2, ki41, 0, stp, krentsin, room6);
        Lesson otherDiscipline = fixture.lesson(semester, NEXT_MONDAY, 4, ki41, 0, ndks, nepyivoda, room6);
        Lesson otherGroup = fixture.lesson(semester, NEXT_MONDAY, 5, ki42, 0, stp, krentsin, room6);
        int forecastBefore = stpForecast();

        UUID changeId = finish(finishing).id();
        publication.publish(drafts.draftFor(MONDAY).id(), "admin");

        assertThat(changes.findById(changeId).orElseThrow().getStatus()).isEqualTo(ChangeStatus.APPLIED);
        assertThat(scheduled(finishing, nextWeek, lab, wednesday, weekAfter)).as("the pair and every later one")
                .containsOnly(false);
        assertThat(scheduled(sameDay, otherDiscipline, otherGroup))
                .as("a later pair of the same day has its own row; other disciplines and groups stay")
                .containsOnly(true);
        assertThat(jdbc.queryForList("SELECT lesson_id FROM change_replaced_lesson WHERE change_id = ?", UUID.class,
                changeId)).containsExactlyInAnyOrder(nextWeek.getId(), lab.getId(), wednesday.getId(),
                weekAfter.getId());
        assertThat(stpForecast()).as("only the same-day pair remains").isEqualTo(2).isLessThan(forecastBefore);

        client.get().uri("/api/public/schedule/group/{id}?from={from}&to={to}", ki41.getId(), NEXT_MONDAY,
                        NEXT_MONDAY).exchange()
                .expectStatus().isOk()
                .expectBody()
                .jsonPath("$.days[0].lessons[?(@.discipline.shortName == 'СТП')]")
                .value(found -> assertThat((List<?>) found).hasSize(2))
                .jsonPath("$.days[0].lessons[?(@.discipline.shortName == 'СТП' && @.kind == 'CANCELLED'"
                        + " && @.reasonText == 'Вичит.' && @.changeId == '%s')]".formatted(changeId))
                .value(found -> assertThat((List<?>) found).hasSize(2))
                .jsonPath("$.days[0].lessons[?(@.discipline.shortName == 'НДКС')].kind")
                .value(found -> assertThat((List<Object>) found).containsExactly("REGULAR"));
    }

    @Test
    void extraPairOfAFinishedDisciplineStillTakesPlace() {
        fixture.load(semester, ki41, stp, 40, krentsin);
        Lesson finishing = fixture.lesson(semester, MONDAY, 2, ki41, 0, stp, krentsin, room6);
        Lesson nextWeek = fixture.lesson(semester, NEXT_MONDAY, 2, ki41, 0, stp, krentsin, room6);
        finish(finishing);
        publication.publish(drafts.draftFor(MONDAY).id(), "admin");
        assertThat(stpForecast()).isZero();

        UUID extra = changeCommands.create(new CreateChangeRequest(ChangeKind.ADDITIONAL, NEXT_MONDAY, 2, null,
                ki41.getId(), 0, null, stp.getId(), krentsin.getId(), room6.getId(), null, ReasonCode.OTHER, null,
                null), "admin").id();
        publication.publish(drafts.draftFor(NEXT_MONDAY).id(), "admin");

        assertThat(lessons.findById(nextWeek.getId()).orElseThrow().isScheduled()).isFalse();
        assertThat(lessons.findAllByChangeIdIn(List.of(extra))).singleElement().satisfies(lesson -> {
            assertThat(lesson.isScheduled()).isTrue();
            assertThat(lesson.getOrigin()).isEqualTo(LessonOrigin.ADDITIONAL);
            assertThat(lesson.getPairNumber()).isEqualTo(2);
        });
        assertThat(stpForecast()).isEqualTo(2);
    }

    @Test
    void subgroupFinishTakesOnlyThatSubgroupsLaterLessons() {
        Lesson finishing = fixture.lesson(semester, MONDAY, 1, ki41, 1, english, krysak, room110);
        Lesson otherSubgroupToday = fixture.lesson(semester, MONDAY, 1, ki41, 2, english, mozharovska, room12);
        Lesson ownNextWeek = fixture.lesson(semester, NEXT_MONDAY, 1, ki41, 1, english, krysak, room110);
        Lesson otherNextWeek = fixture.lesson(semester, NEXT_MONDAY, 1, ki41, 2, english, mozharovska, room12);
        Lesson wholeGroup = fixture.lesson(semester, NEXT_WEDNESDAY, 2, ki41, 0, english, krysak, room110);

        UUID changeId = finish(finishing).id();
        publication.publish(drafts.draftFor(MONDAY).id(), "admin");

        assertThat(scheduled(finishing, ownNextWeek)).containsOnly(false);
        assertThat(scheduled(otherSubgroupToday, otherNextWeek, wholeGroup))
                .as("the other subgroup and the whole group's pairs go on").containsOnly(true);
        assertThat(jdbc.queryForList("SELECT lesson_id FROM change_replaced_lesson WHERE change_id = ?", UUID.class,
                changeId)).containsExactly(ownNextWeek.getId());
    }

    /** An order for a particular day goes before «Вичит.»: a later lesson with its own decision is left to it. */
    @Test
    void laterLessonWithItsOwnDecisionIsLeftToThatDecision() {
        Lesson finishing = fixture.lesson(semester, MONDAY, 2, ki41, 0, stp, krentsin, room6);
        Lesson nextWeek = fixture.lesson(semester, NEXT_MONDAY, 2, ki41, 0, stp, krentsin, room6);
        Lesson weekAfter = fixture.lesson(semester, MONDAY_AFTER, 2, ki41, 0, stp, krentsin, room6);
        ChangeDto substitution = changeCommands.create(new CreateChangeRequest(ChangeKind.REPLACE_TEACHER,
                NEXT_MONDAY, 2, null, ki41.getId(), null, nextWeek.getId(), null, nepyivoda.getId(), null, null,
                ReasonCode.ABSENT, null, null), "admin");

        finish(finishing);
        publication.publish(drafts.draftFor(MONDAY).id(), "admin");

        assertThat(scheduled(nextWeek)).containsOnly(true);
        assertThat(scheduled(weekAfter)).containsOnly(false);
        publication.publish(drafts.draftFor(NEXT_MONDAY).id(), "admin");
        assertThat(changes.findById(substitution.id()).orElseThrow().getStatus()).isEqualTo(ChangeStatus.APPLIED);
        assertThat(lessons.findAllByChangeIdIn(List.of(substitution.id()))).singleElement()
                .satisfies(lesson -> assertThat(lesson.getTeacherId()).isEqualTo(nepyivoda.getId()));
    }

    private ChangeDto finish(Lesson lesson) {
        return changeCommands.create(new CreateChangeRequest(ChangeKind.DISCIPLINE_FINISHED, lesson.getDate(),
                lesson.getPairNumber(), null, lesson.getGroupId(), null, lesson.getId(), null, null, null, null,
                ReasonCode.FINISHED, null, null), "admin");
    }

    private List<Boolean> scheduled(Lesson... of) {
        return Arrays.stream(of)
                .map(lesson -> lessons.findById(lesson.getId()).orElseThrow().isScheduled())
                .toList();
    }

    private int stpForecast() {
        return accounting.progressOfGroup(semester.getId(), ki41.getId()).get(stp.getId()).forecast();
    }
}
