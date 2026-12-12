package ua.vtc.rozklad.core.reports.internal.reconciliation;

import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Objects;
import java.util.TreeSet;
import java.util.UUID;
import java.util.function.BiPredicate;
import ua.vtc.rozklad.core.accounting.AccountingStatus;
import ua.vtc.rozklad.core.accounting.DisciplineProgress;
import ua.vtc.rozklad.core.catalog.DisciplineRef;
import ua.vtc.rozklad.core.catalog.GroupRef;
import ua.vtc.rozklad.core.journal.ColumnState;
import ua.vtc.rozklad.core.journal.GradebookRole;
import ua.vtc.rozklad.core.journal.JournalLessonColumns.GradebookLessons;
import ua.vtc.rozklad.core.journal.JournalLessonColumns.LessonColumn;
import ua.vtc.rozklad.core.journal.TopicProgress;
import ua.vtc.rozklad.core.reports.internal.reconciliation.JournalHealth.EmptyPair;
import ua.vtc.rozklad.core.reports.internal.reconciliation.JournalHealth.Issue;
import ua.vtc.rozklad.core.reports.internal.reconciliation.JournalHealth.Journal;
import ua.vtc.rozklad.core.reports.internal.reconciliation.JournalHealth.Ledger;
import ua.vtc.rozklad.core.reports.internal.reconciliation.JournalHealth.Orphan;
import ua.vtc.rozklad.core.reports.internal.reconciliation.JournalHealth.Row;
import ua.vtc.rozklad.core.reports.internal.reconciliation.JournalHealth.Scope;
import ua.vtc.rozklad.core.reports.internal.reconciliation.JournalHealth.Topics;

/**
 * The pure part of the reconciliation: one row from what the journal, the ledger and the topic plan say about one
 * group × discipline. No I/O, so every rule is unit-tested ({@code ReconcilerTest}).
 *
 * <p>Held hours follow the ledger's rule ({@code HoursLedger}): past pairs × hours per pair, a split discipline
 * counted by the cohort (subgroup k with the whole-group pairs) that has the most pairs, then the most past ones.
 * A column that still has its pair (ACTIVE or HIDDEN) stands for one SCHEDULED lesson, so the journal's held hours
 * equal the ledger's {@code fact} exactly when the column sync is in step with the timetable.
 */
final class Reconciler {

    /** Pairs listed per row (the latest first); the counts are complete. */
    static final int LIST_LIMIT = 30;

    private static final Comparator<LessonColumn> LATEST_FIRST = Comparator.comparing(LessonColumn::date)
            .thenComparingInt(LessonColumn::pair).thenComparingInt(LessonColumn::subgroup).reversed();

    private Reconciler() {
    }

    /**
     * What one row of «Стан журналів» needs to know.
     *
     * @param book          the gradebook with its LESSON columns, {@code null} when the load has the discipline
     *                      but no gradebook exists
     * @param role          the caller's relation ({@code null}: the admin's college view)
     * @param progress      the ledger's row, {@code null} when the discipline is not in the group's load
     * @param topics        the topic plan's progress, {@code null} or {@link TopicProgress#NONE} without a plan
     * @param teacherId     the caller's teacher record (marks «mine» pairs), {@code null} for none
     * @param ended         the ledger's «the pair is over» rule
     */
    record Input(GradebookLessons book, GroupRef group, DisciplineRef discipline, GradebookRole role,
                 DisciplineProgress progress, TopicProgress topics, UUID teacherId,
                 BiPredicate<LocalDate, Integer> ended, int hoursPerPair) {

        Input {
            Objects.requireNonNull(group, "group");
            Objects.requireNonNull(discipline, "discipline");
            Objects.requireNonNull(ended, "ended");
            if (hoursPerPair < 1) {
                throw new IllegalArgumentException("hoursPerPair must be positive");
            }
        }
    }

    static Row row(Input in) {
        // a substitute answers only for the pairs they taught: the plan and the topics are the owner's business
        boolean ownPairs = in.role() == GradebookRole.SUBSTITUTE;
        List<LessonColumn> columns = in.book() == null ? List.of() : in.book().columns().stream()
                .filter(column -> !ownPairs || Objects.equals(column.teacherId(), in.teacherId()))
                .toList();
        List<LessonColumn> present = columns.stream().filter(column -> column.state() != ColumnState.ORPHANED)
                .toList();
        List<LessonColumn> past = present.stream().filter(column -> in.ended().test(column.date(), column.pair()))
                .toList();
        List<LessonColumn> empty = past.stream()
                .filter(column -> column.state() == ColumnState.ACTIVE && column.entries() == 0)
                .sorted(LATEST_FIRST).toList();
        List<LessonColumn> orphans = columns.stream().filter(column -> column.state() == ColumnState.ORPHANED)
                .sorted(LATEST_FIRST).toList();
        int marked = (int) past.stream().filter(column -> column.entries() > 0).count();
        int heldHours = heldPairsOfCohort(present, in.ended()) * in.hoursPerPair();

        Journal journal = new Journal(heldHours, past.size(), marked, empty.size(),
                empty.stream().limit(LIST_LIMIT).map(column -> new EmptyPair(column.columnId(), column.date(),
                        column.pair(), column.subgroup(),
                        in.teacherId() != null && in.teacherId().equals(column.teacherId()))).toList(),
                orphans.size(),
                orphans.stream().limit(LIST_LIMIT).map(column -> new Orphan(column.columnId(), column.date(),
                        column.pair(), column.subgroup(), column.entries())).toList(),
                ownPairs ? Scope.OWN_PAIRS : Scope.GRADEBOOK);
        DisciplineProgress progress = in.progress();
        Ledger ledger = progress == null || ownPairs ? null : new Ledger(progress.plan(), progress.fact(),
                progress.forecast(), progress.status(), progress.hoursBehind());
        TopicProgress plan = in.topics();
        Topics topics = plan == null || plan.topics() == 0 ? null : new Topics(plan.topics(), plan.coveredTopics(),
                plan.plannedHours(), plan.coveredHours(), plan.lagPairs());

        List<Issue> issues = new ArrayList<>();
        if (!empty.isEmpty()) {
            issues.add(Issue.EMPTY_PAIRS);
        }
        if (!orphans.isEmpty()) {
            issues.add(Issue.ORPHANED_COLUMNS);
        }
        if (!ownPairs && in.book() != null && ledger != null && heldHours != ledger.fact()) {
            issues.add(Issue.OUT_OF_SYNC);
        }
        if (!ownPairs && topics != null && topics.lagPairs() > 0) {
            issues.add(Issue.TOPIC_LAG);
        }
        if (ledger != null && ledger.status() == AccountingStatus.WILL_UNDERRUN) {
            issues.add(Issue.BEHIND_PLAN);
        }
        if (in.book() == null) {
            issues.add(Issue.NO_GRADEBOOK);
        }
        return new Row(in.book() == null ? null : in.book().gradebookId(), in.group(), in.discipline(), in.role(),
                ledger, journal, ownPairs ? null : topics, issues);
    }

    /**
     * Past pairs of the cohort the ledger reports: without subgroup pairs every pair; otherwise, for each subgroup
     * k, the pairs of k and of the whole group, and the cohort with the most pairs (then the most past ones) wins.
     */
    static int heldPairsOfCohort(List<LessonColumn> present, BiPredicate<LocalDate, Integer> ended) {
        TreeSet<Integer> subgroups = new TreeSet<>();
        present.stream().map(LessonColumn::subgroup).filter(subgroup -> subgroup > 0).forEach(subgroups::add);
        if (subgroups.isEmpty()) {
            return (int) present.stream().filter(column -> ended.test(column.date(), column.pair())).count();
        }
        int bestSize = -1;
        int bestEnded = -1;
        for (int subgroup : subgroups) {
            List<LessonColumn> cohort = present.stream()
                    .filter(column -> column.subgroup() == 0 || column.subgroup() == subgroup).toList();
            int endedCount = (int) cohort.stream().filter(column -> ended.test(column.date(), column.pair())).count();
            if (cohort.size() > bestSize || (cohort.size() == bestSize && endedCount > bestEnded)) {
                bestSize = cohort.size();
                bestEnded = endedCount;
            }
        }
        return bestEnded;
    }

    /** Rows with issues first, then by group code and discipline (Ukrainian order). */
    static Comparator<Row> order(Comparator<String> collator) {
        return Comparator.comparing((Row row) -> row.issues().isEmpty())
                .thenComparing(row -> row.group().code(), collator)
                .thenComparing(row -> row.discipline().shortName() == null ? row.discipline().name()
                        : row.discipline().shortName(), Comparator.nullsLast(collator));
    }
}
