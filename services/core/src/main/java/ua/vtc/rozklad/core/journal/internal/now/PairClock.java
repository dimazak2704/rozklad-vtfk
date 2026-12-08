package ua.vtc.rozklad.core.journal.internal.now;

import java.time.LocalDate;
import java.time.LocalTime;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import ua.vtc.rozklad.core.journal.GradebookRole;
import ua.vtc.rozklad.core.journal.internal.JournalProblems;
import ua.vtc.rozklad.core.journal.internal.now.NowDtos.PairState;

/**
 * Pure rules of the roll call's time (design §4, §11.2): where a pair stands against the request time, which pair is
 * «now» and whether the caller may write a column of it. A pair without a bell time on today's date is open the
 * whole day, as the gradebook's cell rules have it.
 */
final class PairClock {

    private PairClock() {
    }

    /** A pair of the caller: its date, number and bell times ({@code null} without a bell time). */
    record Slot(LocalDate date, int pair, LocalTime startsAt, LocalTime endsAt) {
    }

    /**
     * The state of every slot, in the given order (by date, then pair): the first one that has not started is
     * {@link PairState#NEXT}, the ones after it {@link PairState#LATER}.
     */
    static List<PairState> states(List<Slot> slots, LocalDate today, LocalTime now) {
        List<PairState> states = new ArrayList<>(slots.size());
        boolean nextSeen = false;
        for (Slot slot : slots) {
            PairState state = baseState(slot, today, now);
            if (state == PairState.LATER && !nextSeen) {
                state = PairState.NEXT;
                nextSeen = true;
            }
            states.add(state);
        }
        return states;
    }

    /**
     * The index of «now»: the first running pair, otherwise the next one; empty when every pair has ended.
     */
    static Optional<Integer> pick(List<PairState> states) {
        int next = states.indexOf(PairState.NEXT);
        int current = states.indexOf(PairState.CURRENT);
        if (current >= 0) {
            return Optional.of(current);
        }
        return next >= 0 ? Optional.of(next) : Optional.empty();
    }

    private static PairState baseState(Slot slot, LocalDate today, LocalTime now) {
        if (slot.date().isBefore(today)) {
            return PairState.PAST;
        }
        if (slot.date().isAfter(today)) {
            return PairState.LATER;
        }
        if (slot.startsAt() == null) {
            return PairState.CURRENT;
        }
        if (now.isBefore(slot.startsAt())) {
            return PairState.LATER;
        }
        return slot.endsAt() != null && !now.isBefore(slot.endsAt()) ? PairState.PAST : PairState.CURRENT;
    }

    /**
     * Why the caller may not write its column of the slot now, or {@code null}, in the order of {@code CellRules}:
     * an owner of some subgroups writes only theirs unless it substitutes in this pair (D-F2); a substitute's access
     * ends {@code substituteSince} (§11.2); a LESSON column opens at the start of its pair. The caller teaches every
     * column it is asked about, so a column made by a change is its own substitution.
     *
     * @param fromChange  the column was made by a change
     * @param ownSubgroup the column is the whole group's, or a subgroup the caller owns, or the caller has no limit
     */
    static String readOnlyReason(GradebookRole role, boolean fromChange, boolean ownSubgroup, Slot slot,
                                 LocalDate today, LocalTime now, LocalDate substituteSince) {
        boolean substitutes = fromChange && !slot.date().isBefore(substituteSince);
        if (role == GradebookRole.OWNER && !ownSubgroup && !substitutes) {
            return fromChange ? JournalProblems.SUBSTITUTE_EXPIRED : JournalProblems.OTHER_SUBGROUP;
        }
        if (role == GradebookRole.SUBSTITUTE && !substitutes) {
            return JournalProblems.SUBSTITUTE_EXPIRED;
        }
        if (!started(slot, today, now)) {
            return JournalProblems.PAIR_NOT_STARTED;
        }
        return null;
    }

    static boolean started(Slot slot, LocalDate today, LocalTime now) {
        if (!slot.date().equals(today)) {
            return slot.date().isBefore(today);
        }
        return slot.startsAt() == null || !now.isBefore(slot.startsAt());
    }
}
