package ua.vtc.rozklad.core.reports.internal.reconciliation;

import java.time.LocalDate;
import java.util.List;
import java.util.Objects;
import java.util.UUID;
import ua.vtc.rozklad.core.accounting.AccountingStatus;
import ua.vtc.rozklad.core.catalog.DisciplineRef;
import ua.vtc.rozklad.core.catalog.GroupRef;
import ua.vtc.rozklad.core.journal.GradebookRole;

/**
 * J-10 «Стан журналів»: the plan → timetable → journal reconciliation of a semester
 * ({@code GET /api/me/reports/reconciliation}, {@code GET /api/admin/reports/reconciliation}).
 *
 * @param today       the day (Kyiv) on which «past» is decided; a pair of today is past after its bell
 * @param hoursPerPair academic hours of one pair (the ledger's setting)
 * @param rows        one per gradebook (group × discipline), rows with issues first
 */
public record JournalHealth(Semester semester, LocalDate today, int hoursPerPair, Totals totals, List<Row> rows) {

    public JournalHealth {
        Objects.requireNonNull(semester, "semester");
        Objects.requireNonNull(today, "today");
        Objects.requireNonNull(totals, "totals");
        rows = List.copyOf(rows);
    }

    public record Semester(UUID id, String name, LocalDate startsOn, LocalDate endsOn) {
    }

    /**
     * Sums over the rows.
     *
     * @param rowsWithIssues rows with at least one issue
     * @param emptyPairs     past pairs without a single cell
     * @param orphanColumns  columns whose pair is gone
     * @param outOfSync      rows whose journal held hours differ from the ledger's fact
     * @param topicLagPairs  past pairs held without a topic while the plan still had one
     * @param behindPlan     rows whose timetable does not cover the plan
     */
    public record Totals(int rows, int rowsWithIssues, int emptyPairs, int orphanColumns, int outOfSync,
                         int topicLagPairs, int behindPlan) {
    }

    /**
     * One gradebook (or, for an admin, a discipline of the load that has no gradebook yet: {@code gradebookId}
     * {@code null}, issue {@link Issue#NO_GRADEBOOK}).
     *
     * @param role    the caller's relation to the gradebook ({@code null} for the admin's view of the college)
     * @param ledger  the accounting ledger's plan / fact / forecast; {@code null} when the discipline is not in the
     *                group's load
     * @param journal what the journal holds
     * @param topics  topic plan progress; {@code null} without a plan
     */
    public record Row(UUID gradebookId, GroupRef group, DisciplineRef discipline, GradebookRole role, Ledger ledger,
                      Journal journal, Topics topics, List<Issue> issues) {

        public Row {
            Objects.requireNonNull(group, "group");
            Objects.requireNonNull(discipline, "discipline");
            Objects.requireNonNull(journal, "journal");
            issues = List.copyOf(issues);
        }
    }

    /** The ledger's numbers in academic hours ({@code DisciplineProgress}). */
    public record Ledger(int plan, int fact, int forecast, AccountingStatus status, int hoursBehind) {
    }

    /**
     * The journal side.
     *
     * @param heldHours  past pairs × hours per pair by the ledger's own rule (a split discipline counts the cohort
     *                   with the most pairs), so it equals the ledger's {@code fact} when the journal is in step
     * @param heldPairs  past pairs of every subgroup (columns that still have their pair)
     * @param markedPairs past pairs with at least one cell
     * @param emptyCount past pairs without a cell; {@code emptyPairs} lists the latest {@value Reconciler#LIST_LIMIT}
     * @param orphanCount columns whose pair is gone; {@code orphans} lists the latest {@value Reconciler#LIST_LIMIT}
     * @param scope      {@code GRADEBOOK}, or {@code OWN_PAIRS} for a substitute (only the caller's pairs count)
     */
    public record Journal(int heldHours, int heldPairs, int markedPairs, int emptyCount, List<EmptyPair> emptyPairs,
                          int orphanCount, List<Orphan> orphans, Scope scope) {

        public Journal {
            emptyPairs = List.copyOf(emptyPairs);
            orphans = List.copyOf(orphans);
            Objects.requireNonNull(scope, "scope");
        }
    }

    public enum Scope {
        GRADEBOOK,
        OWN_PAIRS
    }

    /**
     * A past pair nobody has marked.
     *
     * @param mine the caller teaches it, so the roll call can open it
     */
    public record EmptyPair(UUID columnId, LocalDate date, int pair, int subgroup, boolean mine) {
    }

    /** A column kept for its cells after its pair was cancelled or moved. */
    public record Orphan(UUID columnId, LocalDate date, int pair, int subgroup, int entries) {
    }

    public record Topics(int topics, int coveredTopics, int plannedHours, int coveredHours, int lagPairs) {
    }

    /** What needs attention in a row, in the order the page shows them. */
    public enum Issue {
        /** Past pairs without a single cell. */
        EMPTY_PAIRS,
        /** Columns whose pair is gone but which hold cells. */
        ORPHANED_COLUMNS,
        /** The journal's held hours differ from the ledger's fact: the columns are not in step with the timetable. */
        OUT_OF_SYNC,
        /** Pairs held without a topic while the topic plan still had one. */
        TOPIC_LAG,
        /**
         * The timetable does not cover the plan: the ledger's forecast falls short of it by more than one pair
         * ({@code WILL_UNDERRUN}).
         */
        BEHIND_PLAN,
        /** The discipline is in the load but has no gradebook. */
        NO_GRADEBOOK
    }
}
