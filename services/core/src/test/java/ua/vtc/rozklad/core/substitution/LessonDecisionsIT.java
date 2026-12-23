package ua.vtc.rozklad.core.substitution;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.assertj.core.groups.Tuple.tuple;

import jakarta.persistence.EntityManager;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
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
import ua.vtc.rozklad.core.shared.error.ConflictKind;
import ua.vtc.rozklad.core.shared.time.TimeConfig;
import ua.vtc.rozklad.core.substitution.fixture.ScheduleFixture;
import ua.vtc.rozklad.core.substitution.internal.absence.AbsenceDto;
import ua.vtc.rozklad.core.substitution.internal.absence.AbsenceRequests;
import ua.vtc.rozklad.core.substitution.internal.absence.AbsenceService;
import ua.vtc.rozklad.core.substitution.internal.absence.AffectedLessonDto;
import ua.vtc.rozklad.core.substitution.internal.absence.AffectedLessons;
import ua.vtc.rozklad.core.substitution.internal.change.ChangeCommands;
import ua.vtc.rozklad.core.substitution.internal.change.ChangeDto;
import ua.vtc.rozklad.core.substitution.internal.change.ChangeQueries;
import ua.vtc.rozklad.core.substitution.internal.change.ChangeReplies;
import ua.vtc.rozklad.core.substitution.internal.change.CreateChangeRequest;
import ua.vtc.rozklad.core.support.CoreIntegrationTest;
import ua.vtc.rozklad.core.support.StatementCounter;
import ua.vtc.rozklad.core.support.TestClock;
import ua.vtc.rozklad.core.timetable.Lesson;

/**
 * Which change is the decision of a lesson (DOMAIN §7) and what the dispatcher sees of it: the affected lessons of
 * an absence, the dashboard figures and the mark of a change whose assigned teacher is absent.
 */
@CoreIntegrationTest
class LessonDecisionsIT {

    private static final LocalDate MONDAY = LocalDate.of(2026, 10, 19);

    @Autowired
    private ChangeCommands commands;

    @Autowired
    private ChangeReplies replies;

    @Autowired
    private ChangeQueries queries;

    @Autowired
    private AbsenceService absences;

    @Autowired
    private AffectedLessons affectedLessons;

    @Autowired
    private SubstitutionOverview overview;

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
    private TestClock clock;

    private ScheduleFixture fixture;
    private Semester semester;
    private StudentGroup group;
    private Teacher krentsin;
    private Teacher nepyivoda;
    private Teacher hanza;
    private Discipline stp;
    private Discipline ndks;
    private Room room7;
    private Lesson stpLesson;
    private Lesson ndksLesson;

    @BeforeEach
    void collegeDay() {
        clock.stopAt(LocalDate.of(2026, 10, 16).atTime(10, 0).atZone(TimeConfig.KYIV).toInstant());
        fixture = new ScheduleFixture(transaction, entityManager, jdbc);
        semester = fixture.semester();
        group = fixture.group("4КІ1", 4);
        krentsin = fixture.teacher("Кренцін М.Д.", "Кренцін");
        nepyivoda = fixture.teacher("Непийвода М.В.", "Непийвода");
        hanza = fixture.teacher("Ганза І.П.", "Ганза");
        stp = fixture.discipline("СТП", "Сучасні технології проєктування");
        ndks = fixture.discipline("НДКС", "Надійність, діагностика та експлуатація КС і мереж");
        Room room6 = fixture.room("6");
        room7 = fixture.room("7");
        stpLesson = fixture.lesson(semester, MONDAY, 2, group, 0, stp, krentsin, room6);
        ndksLesson = fixture.lesson(semester, MONDAY, 4, group, 0, ndks, nepyivoda, room6);
        // режим NOTIFY (типовий): заміна підтверджена одразу, а викладач може відповісти «Не можу»
    }

    @AfterEach
    void cleanUp() {
        clock.reset();
        fixture.cleanUp();
    }

    // ---------------------------------------------------------------- the second lesson of a change

    @Test
    void openSwapIsTheDecisionOfTheLessonItMoves() {
        ChangeDto swap = commands.create(swap(), "admin");

        AbsenceDto absence = reportAbsent(nepyivoda, 4);

        assertThat(affectedLessons.of(absence.id())).singleElement().satisfies(item -> {
            assertThat(item.lesson().id()).isEqualTo(ndksLesson.getId());
            assertThat(item.asSubstitute()).isFalse();
            assertThat(item.decision()).isEqualTo(
                    new AffectedLessonDto.Decision(swap.id(), ChangeStatus.CONFIRMED, ChangeKind.SWAP));
        });
        assertThat(overview.summarize(MONDAY)).satisfies(summary -> {
            assertThat(summary.uncoveredLessons()).isZero();
            assertThat(summary.undecidedLessons()).isZero();
        });
    }

    @Test
    void openMergeIsTheDecisionOfTheOtherSubgroupsLesson() {
        Discipline english = fixture.discipline("Ін.мова", "Іноземна мова");
        Lesson first = fixture.lesson(semester, MONDAY, 3, group, 1, english, krentsin, fixture.room("110"));
        Lesson second = fixture.lesson(semester, MONDAY, 3, group, 2, english, nepyivoda, fixture.room("12"));
        ChangeDto merge = commands.create(new CreateChangeRequest(ChangeKind.MERGE_SUBGROUPS, MONDAY, 3, null,
                group.getId(), null, first.getId(), null, null, null, second.getId(), ReasonCode.ABSENT, null, null),
                "admin");

        AbsenceDto absence = reportAbsent(nepyivoda, 3);

        assertThat(affectedLessons.of(absence.id()))
                .extracting(item -> item.lesson().id(), AffectedLessonDto::asSubstitute,
                        item -> item.decision() == null ? null : item.decision().changeId())
                .containsExactlyInAnyOrder(tuple(second.getId(), false, merge.id()),
                        tuple(first.getId(), true, merge.id()));
        assertThat(overview.summarize(MONDAY).uncoveredLessons()).isZero();
    }

    /** A declined swap decided nothing about the lesson it wanted to move: nobody has decided about it at all. */
    @Test
    void declinedSwapIsNoDecisionOfTheLessonItWantedToMove() {
        ChangeDto swap = commands.create(swap(), "admin");
        replies.replyFromBot(swap.id(), nepyivoda.getId(), ConfirmationDecision.DECLINE, null);

        AbsenceDto absence = reportAbsent(nepyivoda, 4);

        assertThat(affectedLessons.of(absence.id())).singleElement()
                .satisfies(item -> assertThat(item.decision()).isNull());
        assertThat(overview.summarize(MONDAY)).satisfies(summary -> {
            assertThat(summary.uncoveredLessons()).isEqualTo(1);
            assertThat(summary.undecidedLessons()).isEqualTo(1);
        });
    }

    // ---------------------------------------------------------------- a new room is not a new teacher

    @Test
    void openRoomChangeDoesNotCoverTheLessonOfAnAbsentTeacher() {
        ChangeDto roomChange = commands.create(roomChange(null), "admin");
        assertThat(overview.summarize(MONDAY).uncoveredLessons()).as("the teacher is present").isZero();

        AbsenceDto absence = reportAbsent(krentsin, 2);

        assertThat(affectedLessons.of(absence.id())).singleElement().satisfies(item -> {
            assertThat(item.asSubstitute()).isFalse();
            assertThat(item.decision()).as("still shown, so the dispatcher can cancel it").isEqualTo(
                    new AffectedLessonDto.Decision(roomChange.id(), ChangeStatus.CONFIRMED, ChangeKind.ROOM_CHANGE));
        });
        assertThat(overview.summarize(MONDAY)).satisfies(summary -> {
            assertThat(summary.uncoveredLessons()).isEqualTo(1);
            assertThat(summary.undecidedLessons()).as("the publication warning counts these").isEqualTo(1);
        });
    }

    /** Another discipline taught by the same teacher (alone, or as one of a split) needs him there as well. */
    @Test
    void openChangeThatKeepsTheAbsentTeacherDoesNotCoverHisLesson() {
        fixture.lesson(semester, MONDAY, 6, group, 1, ndks, null, null);
        fixture.lesson(semester, MONDAY, 6, group, 2, ndks, null, null);

        assertKeepsTheAbsentTeacher(anotherDiscipline(ChangeKind.REPLACE_DISCIPLINE, krentsin, null));
        assertKeepsTheAbsentTeacher(anotherDiscipline(ChangeKind.REPLACE_DISCIPLINE, hanza, krentsin));
        assertKeepsTheAbsentTeacher(anotherDiscipline(ChangeKind.DISCIPLINE_FINISHED, krentsin, null));
    }

    /** A change still waiting for its answer is in {@code pending}: the publication warning adds the two figures up. */
    @Test
    void pendingChangeThatKeepsTheAbsentTeacherIsUncoveredButNotCountedTwice() {
        fixture.setting("substitution.approvalMode", "CONFIRM");
        commands.create(anotherDiscipline(ChangeKind.REPLACE_DISCIPLINE, krentsin, null), "admin");

        reportAbsent(krentsin, 2);

        assertThat(overview.summarize(MONDAY)).satisfies(summary -> {
            assertThat(summary.uncoveredLessons()).isEqualTo(1);
            assertThat(summary.pending()).isEqualTo(1);
            assertThat(summary.undecidedLessons()).isZero();
        });
    }

    @Test
    void coveringALessonWithAnOpenRoomChangeIsRefusedWithTheWayOut() {
        AbsenceDto absence = reportAbsent(krentsin, 2);
        ChangeDto roomChange = commands.create(roomChange(absence.id()), "admin");

        assertThatThrownBy(() -> commands.create(replaceTeacher(hanza, room7, absence.id()), "admin"))
                .isInstanceOfSatisfying(ConflictException.class, conflict -> {
                    assertThat(conflict.getConflicts()).isEmpty();
                    assertThat(conflict.getMessage()).isEqualTo("Для цього заняття вже є рішення: заміна аудиторії "
                            + "(«Підтверджено»). Вона не замінює викладача: скасуйте її, а потрібну аудиторію вкажіть "
                            + "у новому рішенні.");
                });

        commands.cancel(roomChange.id(), "admin");
        ChangeDto cover = commands.create(replaceTeacher(hanza, room7, absence.id()), "admin");
        assertThat(cover.replacement().room().name()).isEqualTo("7");
        assertThat(overview.summarize(MONDAY).uncoveredLessons()).isZero();
    }

    // ---------------------------------------------------------------- blocks

    @Test
    void publishedBlockIsNotTheDecisionOfTheLessonsItCreated() {
        ChangeDto block = commands.create(block(1, 2, hanza), "admin");
        publication.publish(drafts.draftFor(MONDAY).id(), "admin");

        AbsenceDto ofTheBlocksTeacher = reportAbsent(hanza, 1, 2);
        AbsenceDto ofTheReplacedTeacher = reportAbsent(krentsin, 2);

        assertThat(affectedLessons.of(ofTheBlocksTeacher.id()))
                .extracting(item -> item.lesson().pair(), AffectedLessonDto::decision)
                .containsExactly(tuple(1, null), tuple(2, null));
        assertThat(overview.summarize(MONDAY).uncoveredLessons()).isEqualTo(2);
        assertThat(affectedLessons.of(ofTheReplacedTeacher.id())).as("the lesson the block took off").singleElement()
                .satisfies(item -> assertThat(item.decision()).isEqualTo(
                        new AffectedLessonDto.Decision(block.id(), ChangeStatus.APPLIED, ChangeKind.BLOCK)));
    }

    // ---------------------------------------------------------------- a decline settled by another change

    @Test
    void declineIsSettledByAnOpenBlockOverTheLesson() {
        AbsenceDto absence = reportAbsent(krentsin, 2);
        declinedReplacement(absence.id());
        assertThat(overview.summarize(MONDAY).declined()).isEqualTo(1);

        ChangeDto block = commands.create(block(1, 3, hanza), "admin");

        assertSettledBy(block, absence);
    }

    @Test
    void declineIsSettledByAPublishedBlockOverTheLesson() {
        AbsenceDto absence = reportAbsent(krentsin, 2);
        declinedReplacement(absence.id());
        ChangeDto block = commands.create(block(1, 3, hanza), "admin");

        publication.publish(drafts.draftFor(MONDAY).id(), "admin");

        assertSettledBy(block, absence);
    }

    @Test
    void declineIsSettledByASwapThatMovesTheLesson() {
        AbsenceDto absence = reportAbsent(krentsin, 2);
        declinedReplacement(absence.id());

        // пара відсутнього Непийводи (4) віддана Кренціну: його пару з 2-ї переставлено на 4-ту
        ChangeDto swap = commands.create(new CreateChangeRequest(ChangeKind.SWAP, MONDAY, 4, null, group.getId(), null,
                ndksLesson.getId(), null, null, null, stpLesson.getId(), ReasonCode.ABSENT, null, null), "admin");

        assertSettledBy(swap, absence);
    }

    // ---------------------------------------------------------------- an assigned teacher who is absent

    @Test
    void openChangeSaysThatItsAssignedTeacherIsAbsent() {
        ChangeDto additional = commands.create(additional(5, 6, hanza), "admin");
        ChangeDto cover = commands.create(replaceTeacher(hanza, null, null), "admin");
        assertThat(queries.forDate(MONDAY, null)).extracting(ChangeDto::assignedTeacherAbsent)
                .containsExactly(false, false);

        AbsenceDto absence = reportAbsent(hanza, 6);

        assertThat(queries.forDate(MONDAY, null)).extracting(ChangeDto::id, ChangeDto::assignedTeacherAbsent)
                .containsExactlyInAnyOrder(tuple(additional.id(), true), tuple(cover.id(), false));
        assertThat(affectedLessons.of(absence.id())).as("no lesson to list").isEmpty();
        assertThatThrownBy(() -> commands.confirm(additional.id(), "admin"))
                .isInstanceOfSatisfying(ConflictException.class, conflict -> assertThat(conflict.getConflicts())
                        .singleElement().satisfies(found -> {
                            assertThat(found.kind()).isEqualTo(ConflictKind.UNAVAILABLE);
                            assertThat(found.message()).isEqualTo("Ганза І.П. відсутній 19.10.2026 на 6 парі");
                        }));

        absences.cancel(absence.id(), "admin");
        assertThat(queries.get(additional.id()).assignedTeacherAbsent()).isFalse();
    }

    /**
     * The absent teacher's lesson whose substitute is absent too is listed in both absences with one decision:
     * {@code asSubstitute} tells them apart, and the change itself says that it cannot happen.
     */
    @Test
    void lessonOfTwoAbsencesIsToldApartByAsSubstitute() {
        AbsenceDto own = reportAbsent(krentsin, 2);
        ChangeDto cover = commands.create(replaceTeacher(hanza, null, own.id()), "admin");
        AbsenceDto ofTheSubstitute = reportAbsent(hanza, 2);

        AffectedLessonDto.Decision decision = new AffectedLessonDto.Decision(cover.id(), ChangeStatus.CONFIRMED,
                ChangeKind.REPLACE_TEACHER);
        assertThat(affectedLessons.of(own.id()))
                .extracting(item -> item.lesson().id(), AffectedLessonDto::asSubstitute, AffectedLessonDto::decision)
                .containsExactly(tuple(stpLesson.getId(), false, decision));
        assertThat(affectedLessons.of(ofTheSubstitute.id()))
                .extracting(item -> item.lesson().id(), AffectedLessonDto::asSubstitute, AffectedLessonDto::decision)
                .containsExactly(tuple(stpLesson.getId(), true, decision));
        assertThat(queries.get(cover.id())).satisfies(change -> {
            assertThat(change.absenceId()).isEqualTo(own.id());
            assertThat(change.assignedTeacherAbsent()).isTrue();
        });
    }

    @Test
    void changeThatIsNoLongerOpenDoesNotNameAnAbsentTeacher() {
        ChangeDto additional = commands.create(additional(5, 6, hanza), "admin");
        reportAbsent(hanza, 5);

        commands.cancel(additional.id(), "admin");

        assertThat(queries.get(additional.id()).assignedTeacherAbsent()).isFalse();
    }

    // ---------------------------------------------------------------- an absence whose decisions are published

    /** The cabinet warns with it: cancelling the absence brings back no pair a published order gave away. */
    @Test
    void absenceSaysThatItsDecisionsAreInAPublishedOrder() {
        AbsenceDto answered = reportAbsent(krentsin, 2);
        AbsenceDto withANewRoomOnly = reportAbsent(nepyivoda, 4);
        ChangeDto cover = commands.create(replaceTeacher(hanza, null, answered.id()), "admin");
        commands.create(new CreateChangeRequest(ChangeKind.ROOM_CHANGE, MONDAY, 4, null, group.getId(), null,
                ndksLesson.getId(), null, null, room7.getId(), null, ReasonCode.OTHER, null, withANewRoomOnly.id()),
                "admin");
        assertThat(absences.get(answered.id()).hasPublishedChanges()).as("confirmed is not published").isFalse();

        publication.publish(drafts.draftFor(MONDAY).id(), "admin");

        assertThat(queries.get(cover.id()).status()).isEqualTo(ChangeStatus.APPLIED);
        assertThat(absences.get(answered.id()).hasPublishedChanges()).isTrue();
        assertThat(absences.list(MONDAY, MONDAY, null)).extracting(AbsenceDto::id, AbsenceDto::hasPublishedChanges)
                .containsExactlyInAnyOrder(tuple(answered.id(), true), tuple(withANewRoomOnly.id(), false));
        AbsenceDto edited = absences.update(answered.id(), krentsin.getId(), new AbsenceRequests.AbsenceData(MONDAY,
                MONDAY, List.of(2), AbsenceReasonCategory.OTHER, "довідка"), answered.version(), "admin");
        assertThat(edited.hasPublishedChanges()).isTrue();
        absences.cancel(answered.id(), "admin");
        assertThat(absences.ofTeacher(krentsin.getId())).as("the change stays in the order").singleElement()
                .satisfies(absence -> assertThat(absence.hasPublishedChanges()).isTrue());
    }

    @Test
    void publishedChangesOfAbsencesAreReadOnceForTheList() {
        reportAbsent(krentsin, 2);
        long one = StatementCounter.count(() -> absences.list(MONDAY, MONDAY, null));
        reportAbsent(nepyivoda, 4);
        reportAbsent(hanza, 1);

        assertThat(StatementCounter.count(() -> absences.list(MONDAY, MONDAY, null))).isEqualTo(one);
    }

    /** The list reads the absences once, however many changes it has. */
    @Test
    void absencesOfAssignedTeachersAreReadOnceForTheList() {
        commands.create(additional(5, 5, hanza), "admin");
        reportAbsent(hanza, 5, 6, 7);
        long one = StatementCounter.count(() -> queries.forDate(MONDAY, null));
        commands.create(additional(6, 6, krentsin), "admin");
        commands.create(additional(7, 7, nepyivoda), "admin");

        assertThat(StatementCounter.count(() -> queries.forDate(MONDAY, null))).isEqualTo(one);
    }

    /** The change covers the lesson while Кренцін is present and leaves it uncovered once he is absent. */
    private void assertKeepsTheAbsentTeacher(CreateChangeRequest request) {
        ChangeDto change = commands.create(request, "admin");
        AbsenceDto absence = reportAbsent(krentsin, 2);

        assertThat(affectedLessons.of(absence.id())).singleElement().satisfies(item -> {
            assertThat(item.asSubstitute()).isFalse();
            assertThat(item.decision()).isEqualTo(
                    new AffectedLessonDto.Decision(change.id(), ChangeStatus.CONFIRMED, request.kind()));
        });
        assertThat(queries.get(change.id()).assignedTeacherAbsent()).as("how the web tells it from a cover").isTrue();
        assertThat(overview.summarize(MONDAY)).as("%s", request).satisfies(summary -> {
            assertThat(summary.uncoveredLessons()).isEqualTo(1);
            assertThat(summary.undecidedLessons()).isEqualTo(1);
        });

        absences.cancel(absence.id(), "admin");
        assertThat(overview.summarize(MONDAY).uncoveredLessons()).isZero();
        commands.cancel(change.id(), "admin");
    }

    private void assertSettledBy(ChangeDto change, AbsenceDto absence) {
        assertThat(affectedLessons.of(absence.id())).singleElement()
                .satisfies(item -> assertThat(item.decision().changeId()).isEqualTo(change.id()));
        assertThat(overview.summarize(MONDAY)).satisfies(summary -> {
            assertThat(summary.uncoveredLessons()).isZero();
            assertThat(summary.declined()).as("no decline alert any more").isZero();
            assertThat(summary.declinedChanges()).isEmpty();
        });
    }

    /** Кренцін's pair 2 offered to Ганза, who answered «Не можу». */
    private void declinedReplacement(UUID absenceId) {
        ChangeDto declined = commands.create(replaceTeacher(hanza, null, absenceId), "admin");
        replies.replyFromBot(declined.id(), hanza.getId(), ConfirmationDecision.DECLINE, null);
    }

    private AbsenceDto reportAbsent(Teacher teacher, Integer... pairs) {
        return absences.report(teacher.getId(), new AbsenceRequests.AbsenceData(MONDAY, MONDAY, List.of(pairs),
                AbsenceReasonCategory.OTHER, null), AbsenceSource.ADMIN, "admin");
    }

    /** Непийвода's pair 4 moves into Кренцін's pair 2. */
    private CreateChangeRequest swap() {
        return new CreateChangeRequest(ChangeKind.SWAP, MONDAY, 2, null, group.getId(), null, stpLesson.getId(), null,
                null, null, ndksLesson.getId(), ReasonCode.ABSENT, null, null);
    }

    private CreateChangeRequest roomChange(UUID absenceId) {
        return new CreateChangeRequest(ChangeKind.ROOM_CHANGE, MONDAY, 2, null, group.getId(), null,
                stpLesson.getId(), null, null, room7.getId(), null, ReasonCode.OTHER, null, absenceId);
    }

    /** Кренцін's pair 2 gives way to НДКС; {@code second} teaches subgroup 2 of a split ({@code null} = no split). */
    private CreateChangeRequest anotherDiscipline(ChangeKind kind, Teacher teacher, Teacher second) {
        return new CreateChangeRequest(kind, MONDAY, 2, null, group.getId(), null, stpLesson.getId(), ndks.getId(),
                teacher.getId(), null, null, kind == ChangeKind.DISCIPLINE_FINISHED ? ReasonCode.FINISHED
                : ReasonCode.OTHER, null, null, second == null ? null : second.getId(), null);
    }

    private CreateChangeRequest replaceTeacher(Teacher substitute, Room room, UUID absenceId) {
        return new CreateChangeRequest(ChangeKind.REPLACE_TEACHER, MONDAY, 2, null, group.getId(), null,
                stpLesson.getId(), null, substitute.getId(), room == null ? null : room.getId(), null,
                ReasonCode.ABSENT, null, absenceId);
    }

    private CreateChangeRequest block(int from, int to, Teacher teacher) {
        return new CreateChangeRequest(ChangeKind.BLOCK, MONDAY, from, to, group.getId(), 0, null, ndks.getId(),
                teacher.getId(), room7.getId(), null, ReasonCode.OTHER, null, null);
    }

    private CreateChangeRequest additional(int from, int to, Teacher teacher) {
        return new CreateChangeRequest(ChangeKind.ADDITIONAL, MONDAY, from, to, group.getId(), 0, null, stp.getId(),
                teacher.getId(), null, null, ReasonCode.OTHER, null, null);
    }
}
