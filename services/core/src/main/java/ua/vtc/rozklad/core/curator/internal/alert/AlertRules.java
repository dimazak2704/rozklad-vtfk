package ua.vtc.rozklad.core.curator.internal.alert;

import java.time.YearMonth;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import ua.vtc.rozklad.core.curator.AbsenceLevel;
import ua.vtc.rozklad.core.curator.CuratorRules;
import ua.vtc.rozklad.core.curator.ThresholdScope;

/**
 * Pure rules of the curator's threshold alerts (C-07): which thresholds a student has reached in which period, and
 * what to change in the stored alerts so that each crossing is told once.
 *
 * <ul>
 *   <li>SEMESTER scope: one period ({@value #SEMESTER}), the unexcused hours since the semester start;</li>
 *   <li>MONTH scope: every calendar month is a period of its own;</li>
 *   <li>a reached threshold without a row gets one; when several are new in one period at once (10 → 42 hours) only
 *       the highest is told, the lower ones are stored as already delivered;</li>
 *   <li>an undelivered row whose threshold is no longer reached (a corrected mark, a new excuse, a changed rule set)
 *       is withdrawn; a delivered one stays, so the same crossing is never told twice.</li>
 * </ul>
 */
public final class AlertRules {

    /** The period key of the SEMESTER scope. */
    public static final String SEMESTER = "SEMESTER";

    private AlertRules() {
    }

    /** A threshold reached in a period with the hours it was measured on. */
    public record Reached(int threshold, String period, AbsenceLevel level, int measuredHours) {

        public Reached {
            Objects.requireNonNull(period, "period");
            Objects.requireNonNull(level, "level");
        }

        Key key() {
            return new Key(threshold, period);
        }
    }

    /** A stored alert of the student in the semester. */
    public record Stored(UUID id, int threshold, String period, boolean delivered) {

        Key key() {
            return new Key(threshold, period);
        }
    }

    /** What to write: {@code raise} told now, {@code suppress} stored as delivered, {@code withdraw} deleted. */
    public record Changes(List<Reached> raise, List<Reached> suppress, List<UUID> withdraw) {

        public Changes {
            raise = List.copyOf(raise);
            suppress = List.copyOf(suppress);
            withdraw = List.copyOf(withdraw);
        }

        public boolean isEmpty() {
            return raise.isEmpty() && suppress.isEmpty() && withdraw.isEmpty();
        }
    }

    private record Key(int threshold, String period) {
    }

    /**
     * Thresholds reached by unexcused hours.
     *
     * @param wholeUnexcused   unexcused hours of the whole counted range
     * @param monthlyUnexcused unexcused hours per month (used by the MONTH scope)
     */
    public static List<Reached> reached(CuratorRules rules, int wholeUnexcused,
                                        Map<YearMonth, Integer> monthlyUnexcused) {
        List<Reached> reached = new ArrayList<>();
        if (rules.thresholdScope() == ThresholdScope.SEMESTER) {
            addReached(rules, SEMESTER, wholeUnexcused, reached);
        } else {
            monthlyUnexcused.entrySet().stream().sorted(Map.Entry.comparingByKey())
                    .forEach(month -> addReached(rules, month.getKey().toString(), month.getValue(), reached));
        }
        return reached;
    }

    private static void addReached(CuratorRules rules, String period, int hours, List<Reached> into) {
        if (hours >= rules.absenceWarnHours()) {
            into.add(new Reached(rules.absenceWarnHours(), period, AbsenceLevel.WARN, hours));
        }
        if (hours >= rules.absenceCriticalHours()) {
            into.add(new Reached(rules.absenceCriticalHours(), period, AbsenceLevel.CRITICAL, hours));
        }
    }

    /** The changes that bring the stored alerts of one student in line with what is reached now. */
    public static Changes changes(List<Reached> reached, List<Stored> stored) {
        Set<Key> due = new HashSet<>();
        reached.forEach(r -> due.add(r.key()));
        Set<Key> existing = new HashSet<>();
        stored.forEach(s -> existing.add(s.key()));

        List<UUID> withdraw = stored.stream().filter(s -> !s.delivered() && !due.contains(s.key()))
                .map(Stored::id).toList();

        List<Reached> raise = new ArrayList<>();
        List<Reached> suppress = new ArrayList<>();
        reached.stream().map(Reached::period).distinct().forEach(period -> {
            List<Reached> fresh = reached.stream()
                    .filter(r -> r.period().equals(period) && !existing.contains(r.key()))
                    .sorted(Comparator.comparingInt(Reached::threshold))
                    .toList();
            if (fresh.isEmpty()) {
                return;
            }
            int highestKept = stored.stream()
                    .filter(s -> s.period().equals(period) && due.contains(s.key()))
                    .mapToInt(Stored::threshold).max().orElse(0);
            Reached top = fresh.getLast();
            for (Reached r : fresh) {
                // a lower threshold than one already stored or than the new top is not news any more
                if (r == top && r.threshold() > highestKept) {
                    raise.add(r);
                } else {
                    suppress.add(r);
                }
            }
        });
        return new Changes(raise, suppress, withdraw);
    }
}
