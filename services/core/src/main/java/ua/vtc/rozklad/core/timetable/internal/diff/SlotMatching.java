package ua.vtc.rozklad.core.timetable.internal.diff;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Comparator;
import java.util.List;
import java.util.Objects;
import java.util.UUID;
import java.util.function.Function;
import ua.vtc.rozklad.contracts.Parity;

/**
 * The one rule that pairs interchangeable lessons (same group, subgroup, discipline and teacher) of an old and a new
 * timetable, so the generation result («Переставлено N, ще M — в іншій аудиторії») and the version diff
 * («Переміщено», «Інша аудиторія», «Аудиторію призначено») count the same lessons:
 * <ol>
 *   <li>a lesson that kept its slot (weekday, pair, week) is paired with itself, whatever its room;</li>
 *   <li>the rest are paired so that the total distance is the smallest (a day = 20, a pair = 2, another week
 *       = 1, another room = 1), not the nearest one first: an earlier lesson must not take the unchanged slot of
 *       a later one.</li>
 * </ol>
 * Lessons left without a partner stay unmatched (removed or added).
 */
public final class SlotMatching {

    /** Above this many leftovers on one side the exact search gets slow; they are paired greedily instead. */
    private static final int EXACT_LIMIT = 12;

    private SlotMatching() {
    }

    /** Where a lesson stands. */
    public record Slot(int weekday, int pair, Parity parity, UUID roomId) {

        boolean sameTime(Slot other) {
            return weekday == other.weekday && pair == other.pair && parity == other.parity;
        }
    }

    public record Match<F, T>(F from, T to) {
    }

    /**
     * Pairs {@code from} with {@code to} of one identity. The order of the lists breaks ties, so callers pass them
     * sorted by slot.
     */
    public static <F, T> List<Match<F, T>> match(List<F> from, Function<F, Slot> fromSlot, List<T> to,
                                                 Function<T, Slot> toSlot) {
        List<Match<F, T>> matches = new ArrayList<>();
        List<F> restFrom = new ArrayList<>();
        List<T> restTo = new ArrayList<>(to);
        for (F old : from) {
            Slot slot = fromSlot.apply(old);
            T same = restTo.stream().filter(candidate -> slot.sameTime(toSlot.apply(candidate)))
                    .min(Comparator.comparingInt(candidate -> Objects.equals(slot.roomId(),
                            toSlot.apply(candidate).roomId()) ? 0 : 1))
                    .orElse(null);
            if (same == null) {
                restFrom.add(old);
            } else {
                restTo.remove(same);
                matches.add(new Match<>(old, same));
            }
        }
        if (restFrom.isEmpty() || restTo.isEmpty()) {
            return matches;
        }
        int[][] cost = new int[restFrom.size()][restTo.size()];
        for (int i = 0; i < restFrom.size(); i++) {
            for (int j = 0; j < restTo.size(); j++) {
                cost[i][j] = distance(fromSlot.apply(restFrom.get(i)), toSlot.apply(restTo.get(j)));
            }
        }
        int[] partner = Math.min(restFrom.size(), restTo.size()) <= EXACT_LIMIT
                && Math.max(restFrom.size(), restTo.size()) <= EXACT_LIMIT ? cheapest(cost) : greedy(cost);
        for (int i = 0; i < partner.length; i++) {
            if (partner[i] >= 0) {
                matches.add(new Match<>(restFrom.get(i), restTo.get(partner[i])));
            }
        }
        return matches;
    }

    /** How far a lesson moved: a day weighs more than a pair, a pair more than the week or the room. */
    public static int distance(Slot from, Slot to) {
        int days = Math.abs(from.weekday() - to.weekday()) * 20;
        int pairs = Math.abs(from.pair() - to.pair()) * 2;
        int parity = from.parity() == to.parity() ? 0 : 1;
        int room = Objects.equals(from.roomId(), to.roomId()) ? 0 : 1;
        return days + pairs + parity + room;
    }

    /**
     * Minimal total cost assignment of the smaller side (exact, over subsets of the larger side). Returns for
     * each row its column or -1.
     */
    private static int[] cheapest(int[][] cost) {
        int rows = cost.length;
        int cols = cost[0].length;
        boolean transposed = rows > cols;
        int small = transposed ? cols : rows;
        int large = transposed ? rows : cols;
        int states = 1 << large;
        int[][] best = new int[small + 1][states];
        int[][] choice = new int[small + 1][states];
        for (int[] row : best) {
            Arrays.fill(row, Integer.MAX_VALUE);
        }
        best[0][0] = 0;
        for (int i = 0; i < small; i++) {
            for (int used = 0; used < states; used++) {
                if (best[i][used] == Integer.MAX_VALUE) {
                    continue;
                }
                for (int j = 0; j < large; j++) {
                    if ((used & (1 << j)) != 0) {
                        continue;
                    }
                    int value = best[i][used] + (transposed ? cost[j][i] : cost[i][j]);
                    int next = used | (1 << j);
                    if (value < best[i + 1][next]) {
                        best[i + 1][next] = value;
                        choice[i + 1][next] = j;
                    }
                }
            }
        }
        int end = 0;
        for (int used = 0; used < states; used++) {
            if (best[small][used] < best[small][end]) {
                end = used;
            }
        }
        int[] partner = new int[rows];
        Arrays.fill(partner, -1);
        for (int i = small; i > 0; i--) {
            int j = choice[i][end];
            if (transposed) {
                partner[j] = i - 1;
            } else {
                partner[i - 1] = j;
            }
            end &= ~(1 << j);
        }
        return partner;
    }

    /** Cheapest pair first, for an unusually large identity. */
    private static int[] greedy(int[][] cost) {
        int[] partner = new int[cost.length];
        Arrays.fill(partner, -1);
        boolean[] taken = new boolean[cost[0].length];
        int pairs = Math.min(cost.length, cost[0].length);
        for (int k = 0; k < pairs; k++) {
            int bestRow = -1;
            int bestCol = -1;
            for (int i = 0; i < cost.length; i++) {
                if (partner[i] >= 0) {
                    continue;
                }
                for (int j = 0; j < cost[i].length; j++) {
                    if (!taken[j] && (bestRow < 0 || cost[i][j] < cost[bestRow][bestCol])) {
                        bestRow = i;
                        bestCol = j;
                    }
                }
            }
            partner[bestRow] = bestCol;
            taken[bestCol] = true;
        }
        return partner;
    }
}
