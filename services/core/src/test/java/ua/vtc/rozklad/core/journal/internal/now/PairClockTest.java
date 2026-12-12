package ua.vtc.rozklad.core.journal.internal.now;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.LocalDate;
import java.time.LocalTime;
import java.util.List;
import org.junit.jupiter.api.Test;
import ua.vtc.rozklad.core.journal.GradebookRole;
import ua.vtc.rozklad.core.journal.internal.JournalProblems;
import ua.vtc.rozklad.core.journal.internal.now.NowDtos.PairState;
import ua.vtc.rozklad.core.journal.internal.now.PairClock.Slot;

class PairClockTest {

    private static final LocalDate TODAY = LocalDate.of(2026, 11, 20);
    private static final LocalDate SINCE = TODAY.minusDays(14);

    private static Slot slot(LocalDate date, int pair, String from, String to) {
        return new Slot(date, pair, from == null ? null : LocalTime.parse(from),
                to == null ? null : LocalTime.parse(to));
    }

    private static final Slot FIRST = slot(TODAY, 1, "08:30", "09:30");
    private static final Slot SECOND = slot(TODAY, 2, "09:40", "10:40");
    private static final Slot THIRD = slot(TODAY, 3, "11:00", "12:00");
    private static final Slot MONDAY = slot(TODAY.plusDays(3), 1, "08:30", "09:30");

    @Test
    void duringAPairItIsCurrentAndTheFirstLaterOneIsNext() {
        List<PairState> states = PairClock.states(List.of(FIRST, SECOND, THIRD, MONDAY), TODAY,
                LocalTime.of(10, 0));

        assertThat(states).containsExactly(PairState.PAST, PairState.CURRENT, PairState.NEXT, PairState.LATER);
        assertThat(PairClock.pick(states)).contains(1);
    }

    @Test
    void betweenPairsTheNextOneIsPicked() {
        List<PairState> states = PairClock.states(List.of(FIRST, SECOND, THIRD), TODAY, LocalTime.of(10, 50));

        assertThat(states).containsExactly(PairState.PAST, PairState.PAST, PairState.NEXT);
        assertThat(PairClock.pick(states)).contains(2);
    }

    @Test
    void theEndOfAPairBelongsToTheBreakAndItsStartToThePair() {
        assertThat(PairClock.states(List.of(SECOND), TODAY, LocalTime.of(10, 40))).containsExactly(PairState.PAST);
        assertThat(PairClock.states(List.of(SECOND), TODAY, LocalTime.of(9, 40)))
                .containsExactly(PairState.CURRENT);
    }

    @Test
    void afterTheLastPairTheNextDayIsNextAndWithNothingLeftNothingIsPicked() {
        List<PairState> evening = PairClock.states(List.of(THIRD, MONDAY), TODAY, LocalTime.of(18, 0));
        assertThat(evening).containsExactly(PairState.PAST, PairState.NEXT);
        assertThat(PairClock.pick(evening)).contains(1);

        assertThat(PairClock.pick(PairClock.states(List.of(FIRST), TODAY, LocalTime.of(18, 0)))).isEmpty();
        assertThat(PairClock.pick(List.of())).isEmpty();
    }

    @Test
    void aPairOfTodayWithoutBellTimesIsOpenTheWholeDay() {
        Slot saturday = slot(TODAY, 1, null, null);

        assertThat(PairClock.states(List.of(saturday), TODAY, LocalTime.of(7, 0)))
                .containsExactly(PairState.CURRENT);
        assertThat(PairClock.readOnlyReason(GradebookRole.OWNER, false, true, saturday,
                TODAY, LocalTime.of(7, 0), SINCE))
                .isNull();
    }

    @Test
    void anEarlierDayIsPastAndWritable() {
        Slot yesterday = slot(TODAY.minusDays(1), 4, "12:10", "13:10");

        assertThat(PairClock.states(List.of(yesterday), TODAY, LocalTime.of(8, 0))).containsExactly(PairState.PAST);
        assertThat(PairClock.readOnlyReason(GradebookRole.OWNER, false, true, yesterday,
                TODAY, LocalTime.of(8, 0), SINCE))
                .isNull();
    }

    @Test
    void aPairOpensAtItsStart() {
        assertThat(PairClock.readOnlyReason(GradebookRole.OWNER, false, true, THIRD,
                TODAY, LocalTime.of(10, 59), SINCE))
                .isEqualTo(JournalProblems.PAIR_NOT_STARTED);
        assertThat(PairClock.readOnlyReason(GradebookRole.OWNER, false, true, THIRD, TODAY, LocalTime.of(11, 0), SINCE))
                .isNull();
        assertThat(PairClock.readOnlyReason(GradebookRole.OWNER, false, true, MONDAY,
                TODAY, LocalTime.of(23, 0), SINCE))
                .isEqualTo(JournalProblems.PAIR_NOT_STARTED);
    }

    @Test
    void aSubstituteWritesUntilItsAccessEndsAndAnOwnerAlways() {
        Slot old = slot(SINCE.minusDays(1), 1, "08:30", "09:30");
        Slot lastDay = slot(SINCE, 1, "08:30", "09:30");

        assertThat(PairClock.readOnlyReason(GradebookRole.SUBSTITUTE, true, true, old, TODAY, LocalTime.NOON, SINCE))
                .isEqualTo(JournalProblems.SUBSTITUTE_EXPIRED);
        assertThat(PairClock.readOnlyReason(GradebookRole.SUBSTITUTE, true, true, lastDay,
                TODAY, LocalTime.NOON, SINCE))
                .isNull();
        assertThat(PairClock.readOnlyReason(GradebookRole.OWNER, false, true, old,
                TODAY, LocalTime.NOON, SINCE)).isNull();
    }

    @Test
    void anOwnerOfOneSubgroupWritesAnotherOnlyWhileSubstitutingThere() {
        Slot old = slot(SINCE.minusDays(1), 1, "08:30", "09:30");

        assertThat(PairClock.readOnlyReason(GradebookRole.OWNER, false, false, SECOND, TODAY, LocalTime.NOON,
                SINCE)).isEqualTo(JournalProblems.OTHER_SUBGROUP);
        assertThat(PairClock.readOnlyReason(GradebookRole.OWNER, true, false, SECOND, TODAY, LocalTime.NOON,
                SINCE)).isNull();
        assertThat(PairClock.readOnlyReason(GradebookRole.OWNER, true, false, old, TODAY, LocalTime.NOON,
                SINCE)).isEqualTo(JournalProblems.SUBSTITUTE_EXPIRED);
        // власник без обмеження (або своя підгрупа) пише й давню пару зі зміни
        assertThat(PairClock.readOnlyReason(GradebookRole.OWNER, true, true, old, TODAY, LocalTime.NOON,
                SINCE)).isNull();
    }

    @Test
    void theSubgroupRuleComesBeforeThePairStart() {
        assertThat(PairClock.readOnlyReason(GradebookRole.OWNER, false, false, THIRD, TODAY, LocalTime.of(9, 0),
                SINCE)).isEqualTo(JournalProblems.OTHER_SUBGROUP);
    }
}
