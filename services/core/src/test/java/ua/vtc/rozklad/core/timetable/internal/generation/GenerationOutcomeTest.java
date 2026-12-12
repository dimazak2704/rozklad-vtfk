package ua.vtc.rozklad.core.timetable.internal.generation;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import ua.vtc.rozklad.contracts.LessonKind;
import ua.vtc.rozklad.contracts.Parity;
import ua.vtc.rozklad.contracts.UnitWeight;
import ua.vtc.rozklad.contracts.events.ProblemSnapshot.PinnedSlot;
import ua.vtc.rozklad.core.catalog.GroupRef;

/** M2/B8: «Переставлено N з M пар» against the base version, with room changes and per group. */
class GenerationOutcomeTest {

    private static final GroupRef KI1 = new GroupRef(UUID.randomUUID(), "4КІ1", 4);
    private static final GroupRef TK = new GroupRef(UUID.randomUUID(), "2ТК", 2);
    private static final UUID ROOM = UUID.randomUUID();
    private static final UUID OTHER_ROOM = UUID.randomUUID();

    @Test
    void movedRoomChangedAndUnplacedUnitsAreCountedAgainstTheBase() {
        PlanUnit kept = unit(KI1, new PinnedSlot(1, 1, Parity.BOTH, ROOM), UnitWeight.WHOLE);
        PlanUnit otherRoom = unit(KI1, new PinnedSlot(1, 2, Parity.BOTH, ROOM), UnitWeight.WHOLE);
        PlanUnit otherDay = unit(KI1, new PinnedSlot(1, 3, Parity.BOTH, ROOM), UnitWeight.WHOLE);
        PlanUnit otherWeek = unit(TK, new PinnedSlot(2, 5, Parity.NUMERATOR, null), UnitWeight.HALF);
        PlanUnit roomless = unit(TK, new PinnedSlot(2, 6, Parity.BOTH, null), UnitWeight.WHOLE);
        PlanUnit unplaced = unit(TK, new PinnedSlot(3, 5, Parity.BOTH, ROOM), UnitWeight.WHOLE);
        PlanUnit noBase = unit(TK, null, UnitWeight.WHOLE);
        GeneratedLessonsBuilder.Result result = new GeneratedLessonsBuilder.Result(List.of(
                placed(kept, 1, 1, Parity.BOTH, ROOM),
                placed(otherRoom, 1, 2, Parity.BOTH, OTHER_ROOM),
                placed(otherDay, 2, 3, Parity.BOTH, ROOM),
                placed(otherWeek, 2, 5, Parity.DENOMINATOR, ROOM),
                placed(roomless, 2, 6, Parity.BOTH, ROOM),
                placed(noBase, 4, 5, Parity.BOTH, ROOM)), List.of(unplaced));

        GenerationOutcome outcome = GenerationOutcome.of(result, GeneratedLessonsBuilder.Placement::roomId,
                Map.of(KI1.id(), KI1, TK.id(), TK));

        assertThat(outcome.total()).isEqualTo(6);
        assertThat(outcome.moved()).as("another day, another week, unplaced").isEqualTo(3);
        assertThat(outcome.roomChanged()).as("a base lesson without a room has no room to change").isEqualTo(1);
        assertThat(outcome.roomAssigned()).as("the roomless base lesson got a room in its own slot").isEqualTo(1);
        assertThat(outcome.added()).as("a load unit the base did not have").isEqualTo(1);
        assertThat(outcome.kept()).isZero();
        assertThat(outcome.perGroup()).containsExactly(
                new GenerationOutcome.GroupOutcome(TK, 2, 3),
                new GenerationOutcome.GroupOutcome(KI1, 1, 3));
    }

    /** The draft holds total - unplaced + added + kept lessons: the UI explains 1077 against «з 1074». */
    @Test
    void pinnedLessonsAreKeptApartFromTheBaseline() {
        PlanUnit free = unit(KI1, new PinnedSlot(1, 1, Parity.BOTH, ROOM), UnitWeight.WHOLE);
        PlanUnit pinned = new PlanUnit("pin:1", null, KI1.id(), 0, UUID.randomUUID(), null, UnitWeight.WHOLE,
                LessonKind.MIXED, null, null, null, false, new PinnedSlot(2, 2, Parity.BOTH, ROOM), UUID.randomUUID());
        GeneratedLessonsBuilder.Result result = new GeneratedLessonsBuilder.Result(List.of(
                placed(free, 1, 1, Parity.BOTH, ROOM), placed(pinned, 2, 2, Parity.BOTH, ROOM)), List.of());

        GenerationOutcome outcome = GenerationOutcome.of(result, GeneratedLessonsBuilder.Placement::roomId,
                Map.of(KI1.id(), KI1));

        assertThat(outcome.total()).isEqualTo(1);
        assertThat(outcome.kept()).isEqualTo(1);
        assertThat(outcome.added()).isZero();
        assertThat(outcome.roomAssigned()).isZero();
    }

    /**
     * Stand, 4КІ2 СТП: two units of one load item (Пн4 r301, Ср1 r304) came back swapped (Ср4, Пн4), both in r208.
     * Lesson by lesson Пн4 only changed its room and one lesson moved, as the version diff says; comparing each
     * unit with its own start counted two moves and no room change.
     */
    @Test
    void swappedIdenticalUnitsCountAsTheLessonsTheDiffShows() {
        UUID stp = UUID.randomUUID();
        UUID teacher = UUID.randomUUID();
        PlanUnit monday = twin(stp, teacher, new PinnedSlot(1, 4, Parity.BOTH, ROOM));
        PlanUnit wednesday = twin(stp, teacher, new PinnedSlot(3, 1, Parity.BOTH, OTHER_ROOM));
        UUID room208 = UUID.randomUUID();
        GeneratedLessonsBuilder.Result result = new GeneratedLessonsBuilder.Result(List.of(
                placed(monday, 3, 4, Parity.BOTH, room208), placed(wednesday, 1, 4, Parity.BOTH, room208)), List.of());

        GenerationOutcome outcome = GenerationOutcome.of(result, GeneratedLessonsBuilder.Placement::roomId,
                Map.of(KI1.id(), KI1));

        assertThat(outcome.total()).isEqualTo(2);
        assertThat(outcome.moved()).isEqualTo(1);
        assertThat(outcome.roomChanged()).isEqualTo(1);
        assertThat(outcome.perGroup()).containsExactly(new GenerationOutcome.GroupOutcome(KI1, 1, 2));
    }

    /**
     * Stand, 4РТ2 МтаМ: two roomless lessons on Friday 1 and 3; the solver put the Friday-3 unit on Monday 1 and the
     * Friday-1 unit on Friday 3 with a room. One lesson kept its slot and got a room, one moved.
     */
    @Test
    void aKeptSlotCountsAsKeptWhicheverTwinHoldsIt() {
        UUID discipline = UUID.randomUUID();
        UUID teacher = UUID.randomUUID();
        PlanUnit friday1 = twin(discipline, teacher, new PinnedSlot(5, 1, Parity.BOTH, null));
        PlanUnit friday3 = twin(discipline, teacher, new PinnedSlot(5, 3, Parity.BOTH, null));
        GeneratedLessonsBuilder.Result result = new GeneratedLessonsBuilder.Result(List.of(
                placed(friday1, 5, 3, Parity.BOTH, ROOM), placed(friday3, 1, 1, Parity.BOTH, OTHER_ROOM)), List.of());

        GenerationOutcome outcome = GenerationOutcome.of(result, GeneratedLessonsBuilder.Placement::roomId,
                Map.of(KI1.id(), KI1));

        assertThat(outcome.moved()).isEqualTo(1);
        assertThat(outcome.roomAssigned()).isEqualTo(1);
        assertThat(outcome.roomChanged()).isZero();
        assertThat(outcome.added()).isZero();
    }

    @Test
    void aRunWithoutABaseHasNothingToCompare() {
        GeneratedLessonsBuilder.Result result = new GeneratedLessonsBuilder.Result(
                List.of(placed(unit(KI1, null, UnitWeight.WHOLE), 1, 1, Parity.BOTH, ROOM)), List.of());

        assertThat(GenerationOutcome.of(result, GeneratedLessonsBuilder.Placement::roomId, Map.of()))
                .isEqualTo(new GenerationOutcome(0, 0, 0, List.of(), 0, 1, 0));
    }

    private static PlanUnit unit(GroupRef group, PinnedSlot initial, UnitWeight weight) {
        return new PlanUnit(UUID.randomUUID().toString(), null, group.id(), 0, UUID.randomUUID(), null, weight,
                LessonKind.MIXED, null, null, null, false, null, null, initial, null);
    }

    /** A unit of the same load item: same group, subgroup, discipline and teacher. */
    private static PlanUnit twin(UUID discipline, UUID teacher, PinnedSlot initial) {
        return new PlanUnit(UUID.randomUUID().toString(), null, KI1.id(), 0, discipline, teacher, UnitWeight.WHOLE,
                LessonKind.MIXED, null, null, null, false, null, null, initial, null);
    }

    private static GeneratedLessonsBuilder.Placement placed(PlanUnit unit, int weekday, int pair, Parity parity,
                                                            UUID room) {
        return new GeneratedLessonsBuilder.Placement(unit, weekday, pair, parity, room);
    }
}
