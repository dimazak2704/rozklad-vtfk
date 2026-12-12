package ua.vtc.rozklad.core.reports.internal.reconciliation;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.UUID;
import java.util.function.BiPredicate;
import org.junit.jupiter.api.Test;
import ua.vtc.rozklad.core.accounting.AccountingStatus;
import ua.vtc.rozklad.core.accounting.DisciplineProgress;
import ua.vtc.rozklad.core.catalog.DisciplineRef;
import ua.vtc.rozklad.core.catalog.GroupRef;
import ua.vtc.rozklad.core.journal.ColumnState;
import ua.vtc.rozklad.core.journal.GradebookRole;
import ua.vtc.rozklad.core.journal.JournalLessonColumns.GradebookLessons;
import ua.vtc.rozklad.core.journal.JournalLessonColumns.LessonColumn;
import ua.vtc.rozklad.core.journal.TopicProgress;
import ua.vtc.rozklad.core.reports.internal.reconciliation.JournalHealth.Issue;
import ua.vtc.rozklad.core.reports.internal.reconciliation.JournalHealth.Row;
import ua.vtc.rozklad.core.reports.internal.reconciliation.JournalHealth.Scope;
import ua.vtc.rozklad.core.shared.text.UkrainianText;

class ReconcilerTest {

    private static final LocalDate TODAY = LocalDate.of(2026, 11, 20);
    /** Before today, or today's pairs 1 and 2 (their bells have rung at 10:00). */
    private static final BiPredicate<LocalDate, Integer> ENDED = (date, pair) -> date.isBefore(TODAY)
            || (date.isEqual(TODAY) && pair <= 2);
    private static final UUID ME = UUID.randomUUID();
    private static final UUID COLLEAGUE = UUID.randomUUID();
    private static final GroupRef GROUP = new GroupRef(UUID.randomUUID(), "4КІ1", 4);
    private static final DisciplineRef STP = new DisciplineRef(UUID.randomUUID(), "СТП",
            "Сучасні технології проєктування", null);

    @Test
    void anEmptyPastPairIsListedLatestFirstAndAFuturePairIsNot() {
        GradebookLessons book = book(
                column(TODAY.minusDays(7), 1, 0, ColumnState.ACTIVE, 12, ME),
                column(TODAY.minusDays(3), 2, 0, ColumnState.ACTIVE, 0, ME),
                column(TODAY.minusDays(1), 1, 0, ColumnState.ACTIVE, 0, COLLEAGUE),
                column(TODAY, 3, 0, ColumnState.ACTIVE, 0, ME),
                column(TODAY.plusDays(3), 1, 0, ColumnState.ACTIVE, 0, ME));

        Row row = Reconciler.row(input(book, GradebookRole.OWNER, progress(64, 6, 10), null));

        assertThat(row.journal().heldPairs()).isEqualTo(3);
        assertThat(row.journal().markedPairs()).isEqualTo(1);
        assertThat(row.journal().emptyCount()).isEqualTo(2);
        assertThat(row.journal().emptyPairs()).extracting(JournalHealth.EmptyPair::date)
                .containsExactly(TODAY.minusDays(1), TODAY.minusDays(3));
        assertThat(row.journal().emptyPairs()).extracting(JournalHealth.EmptyPair::mine).containsExactly(false, true);
        assertThat(row.journal().heldHours()).isEqualTo(6).isEqualTo(row.ledger().fact());
        assertThat(row.issues()).containsExactly(Issue.EMPTY_PAIRS);
        assertThat(row.journal().scope()).isEqualTo(Scope.GRADEBOOK);
    }

    @Test
    void todaysPairCountsOnceItsBellHasRung() {
        GradebookLessons book = book(column(TODAY, 2, 0, ColumnState.ACTIVE, 0, ME),
                column(TODAY, 3, 0, ColumnState.ACTIVE, 0, ME));

        Row row = Reconciler.row(input(book, GradebookRole.OWNER, progress(64, 2, 4), null));

        assertThat(row.journal().emptyPairs()).extracting(JournalHealth.EmptyPair::pair).containsExactly(2);
        assertThat(row.journal().heldHours()).isEqualTo(2);
    }

    @Test
    void hiddenPairsCountAsHeldButAreNotFlaggedAndOrphansAreSeparate() {
        GradebookLessons book = book(column(TODAY.minusDays(5), 1, 0, ColumnState.HIDDEN, 0, ME),
                column(TODAY.minusDays(4), 1, 0, ColumnState.ORPHANED, 3, ME),
                column(TODAY.minusDays(2), 1, 0, ColumnState.ACTIVE, 5, ME));

        Row row = Reconciler.row(input(book, GradebookRole.OWNER, progress(64, 4, 8), null));

        assertThat(row.journal().heldPairs()).isEqualTo(2);
        assertThat(row.journal().heldHours()).isEqualTo(4);
        assertThat(row.journal().emptyCount()).isZero();
        assertThat(row.journal().orphanCount()).isEqualTo(1);
        assertThat(row.journal().orphans().getFirst().entries()).isEqualTo(3);
        assertThat(row.issues()).containsExactly(Issue.ORPHANED_COLUMNS);
    }

    @Test
    void heldHoursFollowTheLedgersCohortForASplitDiscipline() {
        // the whole group twice, subgroup 1 three times, subgroup 2 once: cohort 1 = 5 pairs (4 past)
        GradebookLessons book = book(column(TODAY.minusDays(10), 1, 0, ColumnState.ACTIVE, 1, ME),
                column(TODAY.minusDays(9), 1, 0, ColumnState.ACTIVE, 1, ME),
                column(TODAY.minusDays(8), 2, 1, ColumnState.ACTIVE, 1, ME),
                column(TODAY.minusDays(8), 3, 2, ColumnState.ACTIVE, 1, ME),
                column(TODAY.minusDays(1), 2, 1, ColumnState.ACTIVE, 1, ME),
                column(TODAY.plusDays(1), 2, 1, ColumnState.ACTIVE, 0, ME));

        Row row = Reconciler.row(input(book, GradebookRole.OWNER, progress(64, 8, 10), null));

        assertThat(row.journal().heldPairs()).as("every subgroup's past pairs").isEqualTo(5);
        assertThat(row.journal().heldHours()).as("cohort of subgroup 1").isEqualTo(8);
        assertThat(row.issues()).isEmpty();
    }

    @Test
    void aJournalThatDiffersFromTheLedgerIsOutOfSync() {
        GradebookLessons book = book(column(TODAY.minusDays(2), 1, 0, ColumnState.ACTIVE, 4, ME));

        Row row = Reconciler.row(input(book, GradebookRole.OWNER, progress(64, 6, 20), null));

        assertThat(row.journal().heldHours()).isEqualTo(2);
        assertThat(row.issues()).containsExactly(Issue.OUT_OF_SYNC);
        assertThat(Reconciler.row(input(book, GradebookRole.OWNER, null, null)).issues())
                .as("no load row: nothing to compare with").isEmpty();
    }

    @Test
    void topicLagIsAnIssueAndAPlanWithoutTopicsIsNoPlan() {
        GradebookLessons book = book(column(TODAY.minusDays(2), 1, 0, ColumnState.ACTIVE, 4, ME));

        Row lagging = Reconciler.row(input(book, GradebookRole.OWNER, progress(64, 2, 20),
                new TopicProgress(10, 2, 64, 6, 3)));
        Row none = Reconciler.row(input(book, GradebookRole.OWNER, progress(64, 2, 20), TopicProgress.NONE));

        assertThat(lagging.issues()).containsExactly(Issue.TOPIC_LAG);
        assertThat(lagging.topics().lagPairs()).isEqualTo(3);
        assertThat(none.topics()).isNull();
        assertThat(none.issues()).isEmpty();
    }

    @Test
    void aTimetableThatDoesNotCoverThePlanIsBehindPlan() {
        GradebookLessons book = book(column(TODAY.minusDays(2), 1, 0, ColumnState.ACTIVE, 4, ME));
        DisciplineProgress short_ = new DisciplineProgress(GROUP.id(), STP.id(), 64, 2, 10, 12,
                AccountingStatus.WILL_UNDERRUN, null);

        Row row = Reconciler.row(input(book, GradebookRole.OWNER, short_, null));

        assertThat(row.issues()).containsExactly(Issue.BEHIND_PLAN);
        assertThat(row.ledger().hoursBehind()).isEqualTo(52);
        assertThat(Reconciler.row(input(book, GradebookRole.SUBSTITUTE, short_, null)).issues())
                .as("not a substitute's business").isEmpty();
    }

    @Test
    void aSubstituteAnswersOnlyForOwnPairs() {
        GradebookLessons book = book(column(TODAY.minusDays(3), 1, 0, ColumnState.ACTIVE, 0, COLLEAGUE),
                column(TODAY.minusDays(2), 4, 0, ColumnState.ACTIVE, 0, ME),
                column(TODAY.minusDays(1), 1, 0, ColumnState.ORPHANED, 2, COLLEAGUE));

        Row row = Reconciler.row(input(book, GradebookRole.SUBSTITUTE, progress(64, 30, 60),
                new TopicProgress(10, 1, 64, 2, 9)));

        assertThat(row.journal().scope()).isEqualTo(Scope.OWN_PAIRS);
        assertThat(row.journal().emptyPairs()).singleElement()
                .satisfies(pair -> assertThat(pair.mine()).isTrue());
        assertThat(row.journal().orphanCount()).isZero();
        assertThat(row.ledger()).isNull();
        assertThat(row.topics()).isNull();
        assertThat(row.issues()).containsExactly(Issue.EMPTY_PAIRS);
    }

    @Test
    void aDisciplineOfTheLoadWithoutAGradebook() {
        Row row = Reconciler.row(input(null, null, progress(64, 0, 64), null));

        assertThat(row.gradebookId()).isNull();
        assertThat(row.issues()).containsExactly(Issue.NO_GRADEBOOK);
        assertThat(row.journal().heldPairs()).isZero();
    }

    @Test
    void longListsAreCappedButCountedInFull() {
        List<LessonColumn> columns = new ArrayList<>();
        for (int day = 1; day <= Reconciler.LIST_LIMIT + 5; day++) {
            columns.add(column(TODAY.minusDays(day), 1, 0, ColumnState.ACTIVE, 0, ME));
        }

        Row row = Reconciler.row(input(new GradebookLessons(UUID.randomUUID(), GROUP.id(), STP.id(), columns),
                GradebookRole.OWNER, null, null));

        assertThat(row.journal().emptyCount()).isEqualTo(Reconciler.LIST_LIMIT + 5);
        assertThat(row.journal().emptyPairs()).hasSize(Reconciler.LIST_LIMIT);
        assertThat(row.journal().emptyPairs().getFirst().date()).isEqualTo(TODAY.minusDays(1));
    }

    @Test
    void rowsWithIssuesComeFirstThenByGroupInUkrainianOrder() {
        GroupRef ki2 = new GroupRef(UUID.randomUUID(), "4КІ2", 4);
        GroupRef ie1 = new GroupRef(UUID.randomUUID(), "3ІЕ1", 3);
        Row clean = Reconciler.row(new Reconciler.Input(book(), ki2, STP, null, null, null, null, ENDED, 2));
        Row cleanFirst = Reconciler.row(new Reconciler.Input(book(), ie1, STP, null, null, null, null, ENDED, 2));
        Row broken = Reconciler.row(new Reconciler.Input(null, ki2, STP, null, progress(10, 0, 10), null, null,
                ENDED, 2));
        List<Row> rows = new ArrayList<>(List.of(clean, broken, cleanFirst));

        rows.sort(Reconciler.order(UkrainianText.collator()));

        assertThat(rows).containsExactly(broken, cleanFirst, clean);
    }

    @Test
    void inputRejectsANonPositivePairLength() {
        assertThatThrownBy(() -> new Reconciler.Input(book(), GROUP, STP, null, null, null, null, ENDED, 0))
                .isInstanceOf(IllegalArgumentException.class);
    }

    private static Reconciler.Input input(GradebookLessons book, GradebookRole role, DisciplineProgress progress,
                                          TopicProgress topics) {
        return new Reconciler.Input(book, GROUP, STP, role, progress, topics, ME, ENDED, 2);
    }

    private static GradebookLessons book(LessonColumn... columns) {
        return new GradebookLessons(UUID.randomUUID(), GROUP.id(), STP.id(),
                List.of(columns).stream().sorted(Comparator.comparing(LessonColumn::date)).toList());
    }

    private static LessonColumn column(LocalDate date, int pair, int subgroup, ColumnState state, int entries,
                                       UUID teacher) {
        return new LessonColumn(UUID.randomUUID(), teacher, date, pair, subgroup, state, false, entries);
    }

    private static DisciplineProgress progress(int plan, int fact, int forecast) {
        return new DisciplineProgress(GROUP.id(), STP.id(), plan, fact, forecast - fact, forecast,
                AccountingStatus.ON_TRACK, null);
    }
}
