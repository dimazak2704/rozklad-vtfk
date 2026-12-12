package ua.vtc.rozklad.core.reports.internal;

import com.fasterxml.jackson.annotation.JsonProperty;
import java.time.LocalDate;
import java.util.List;
import java.util.Objects;
import ua.vtc.rozklad.core.accounting.AccountingStatus;
import ua.vtc.rozklad.core.catalog.DisciplineRef;
import ua.vtc.rozklad.core.catalog.GroupRef;
import ua.vtc.rozklad.core.catalog.TeacherRef;

/**
 * D-04 «Мій табель»: the hours one teacher taught in a month, from the accounting ledger
 * ({@code AccountingQueries.ledgerLessons}). Served as JSON by {@code GET /api/me/reports/timesheet} and printed by
 * {@link TeacherTimesheetBuilder}.
 *
 * <p>{@code held} hours are pairs that are over (the ledger's {@code fact}), {@code planned} hours are pairs of the
 * month still ahead in the timetable. A row is one group × discipline × subgroup; a stream pair counts in each of
 * its groups, as in the ledger.
 *
 * @param month        ISO month, {@code 2026-11}
 * @param today        the day the held/planned split was made (Kyiv)
 * @param daysInMonth  28..31, the columns of the day grid
 * @param hoursPerPair the ledger's academic hours per pair
 * @param rows         ordered by group code, discipline short name, subgroup
 */
public record TeacherTimesheet(String month, LocalDate today, TeacherRef teacher, int daysInMonth, int hoursPerPair,
                               List<Row> rows, Totals totals) {

    public TeacherTimesheet {
        Objects.requireNonNull(month, "month");
        Objects.requireNonNull(today, "today");
        Objects.requireNonNull(teacher, "teacher");
        Objects.requireNonNull(totals, "totals");
        rows = List.copyOf(rows);
    }

    /**
     * One group × discipline × subgroup.
     *
     * @param subgroup          0 for the whole group
     * @param days              days of the month with a pair, ascending
     * @param changeLessons     pairs that came from a change of an order (substitution, swap, room change)
     * @param additionalLessons extra pairs added by an order
     * @param stream            some pairs are stream pairs (one class for several groups)
     * @param progress          the ledger's semester plan / fact / forecast of the group × discipline, {@code null}
     *                          when the discipline has no load item for the group (outside the load)
     */
    public record Row(GroupRef group, DisciplineRef discipline, int subgroup, List<Day> days, int lessons,
                      int heldHours, int plannedHours, int changeLessons, int additionalLessons, boolean stream,
                      Progress progress) {

        public Row {
            Objects.requireNonNull(group, "group");
            Objects.requireNonNull(discipline, "discipline");
            days = List.copyOf(days);
        }

        @JsonProperty
        public int totalHours() {
            return heldHours + plannedHours;
        }
    }

    /** Hours of one day of the month; {@code pairs} are the pair numbers in order. */
    public record Day(int day, int heldHours, int plannedHours, List<Integer> pairs) {

        public Day {
            pairs = List.copyOf(pairs);
        }

        @JsonProperty
        public int totalHours() {
            return heldHours + plannedHours;
        }
    }

    /** The ledger's row of the semester for the group × discipline (whole group, every teacher). */
    public record Progress(int plan, int fact, int forecast, AccountingStatus status) {
    }

    /** Sums over the rows, and per day of the month for the day grid's last line. */
    public record Totals(int lessons, int heldHours, int plannedHours, int changeLessons, int additionalLessons,
                         List<Day> days) {

        public Totals {
            days = List.copyOf(days);
        }

        @JsonProperty
        public int totalHours() {
            return heldHours + plannedHours;
        }
    }
}
