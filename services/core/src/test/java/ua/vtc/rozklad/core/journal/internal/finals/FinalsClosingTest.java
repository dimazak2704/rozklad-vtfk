package ua.vtc.rozklad.core.journal.internal.finals;

import static org.assertj.core.api.Assertions.assertThat;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import ua.vtc.rozklad.core.journal.ColumnKind;
import ua.vtc.rozklad.core.journal.ColumnState;
import ua.vtc.rozklad.core.journal.GradeScale;
import ua.vtc.rozklad.core.journal.JournalDebts;
import ua.vtc.rozklad.core.journal.JournalFinals.Control;
import ua.vtc.rozklad.core.journal.JournalFinals.Status;
import ua.vtc.rozklad.core.journal.MarkAverageMode;
import ua.vtc.rozklad.core.journal.internal.controlperiod.ControlPeriodCalculator.Column;
import ua.vtc.rozklad.core.journal.internal.controlperiod.ControlPeriodGrid.Entry;
import ua.vtc.rozklad.core.journal.internal.controlperiod.ControlPeriodSettings;
import ua.vtc.rozklad.core.journal.internal.controlperiod.ControlPeriodStore.StoredConfig;
import ua.vtc.rozklad.core.journal.internal.finals.FinalsAssembler.Sheet;
import ua.vtc.rozklad.core.journal.internal.finals.FinalsDtos.ChecklistItemDto;
import ua.vtc.rozklad.core.journal.internal.finals.FinalsDtos.FinalValueDto;
import ua.vtc.rozklad.core.journal.internal.finals.FinalsDtos.Severity;
import ua.vtc.rozklad.core.journal.internal.finals.FinalsService.Loaded;
import ua.vtc.rozklad.core.journal.internal.finals.FinalsService.Reconcile;
import ua.vtc.rozklad.core.journal.internal.finals.FinalsStore.BookRow;
import ua.vtc.rozklad.core.journal.internal.finals.FinalsStore.DebtRow;

/**
 * The finals of a whole gradebook from its columns and cells ({@link FinalsAssembler}), the debts a close opens,
 * updates and withdraws, and the closing checklist.
 */
class FinalsClosingTest {

    private static final LocalDate START = LocalDate.of(2026, 9, 1);
    private static final LocalDate KP1_END = LocalDate.of(2026, 10, 31);
    private static final LocalDate END = LocalDate.of(2026, 12, 30);
    private static final LocalDate TODAY = LocalDate.of(2026, 12, 20);
    private static final UUID GRADEBOOK = UUID.randomUUID();
    private static final UUID L1 = UUID.randomUUID();
    private static final UUID L2 = UUID.randomUUID();
    private static final UUID L3 = UUID.randomUUID();
    private static final UUID L4 = UUID.randomUUID();
    private static final UUID KP1 = UUID.randomUUID();
    private static final UUID KP2 = UUID.randomUUID();
    private static final UUID EXAM = UUID.randomUUID();
    private static final UUID FINAL = UUID.randomUUID();
    private static final UUID ANNA = UUID.fromString("00000000-0000-4000-8000-000000000001");
    private static final UUID BOHDAN = UUID.fromString("00000000-0000-4000-8000-000000000002");
    private static final UUID VIRA = UUID.fromString("00000000-0000-4000-8000-000000000003");
    private static final UUID HLIB = UUID.fromString("00000000-0000-4000-8000-000000000004");

    @Test
    void computesFinalsFromTheControlPeriodsAndTheExam() {
        List<Entry> cells = new ArrayList<>(List.of(
                grade(L1, ANNA, 4), grade(L2, ANNA, 5), grade(L3, ANNA, 5), grade(EXAM, ANNA, 4),
                grade(L1, BOHDAN, 2), grade(L3, BOHDAN, 2), grade(EXAM, BOHDAN, 2),
                grade(L1, VIRA, 5), grade(L3, VIRA, 5),
                new Entry(EXAM, VIRA, null, MarkAverageMode.ZERO, BigDecimal.ZERO, null),
                grade(L1, HLIB, 5), grade(L3, HLIB, 5), grade(EXAM, HLIB, 5)));
        Sheet sheet = sheet(book(Control.EXAM, List.of()), cells);

        Map<UUID, FinalCalculator.Result> results = sheet.results();
        // Анна: КП1 = (4+5)/2 = 4,5 → 5, КП2 = 5, іспит 4: 5×0,25 + 5×0,25 + 4×0,5 = 4,5 → 5
        assertThat(results.get(ANNA).value()).isEqualByComparingTo("5");
        assertThat(results.get(ANNA).computed().text())
                .isEqualTo("КП1 5 ×0,25 + КП2 5 ×0,25 + Іспит 4 ×0,5 = 4,5 → 5");
        assertThat(results.get(BOHDAN).value()).isEqualByComparingTo("2");
        // «на» на іспиті: 5×0,5 + 0×0,5 = 2,5 → 3
        assertThat(results.get(VIRA).value()).isEqualByComparingTo("3");
        assertThat(sheet.finalColumnId()).isEqualTo(FINAL);
        assertThat(sheet.examColumnId()).isEqualTo(EXAM);

        List<FinalValueDto> values = FinalsViews.values(sheet);
        assertThat(values).extracting(FinalValueDto::studentId).containsExactly(ANNA, BOHDAN, VIRA, HLIB);
        assertThat(values.getFirst().columnId()).isEqualTo(FINAL);
        assertThat(values.getFirst().terms()).hasSize(3);
    }

    @Test
    void aStudentWithoutAnExamGradeIsIncompleteAndBlocksTheClose() {
        Sheet sheet = sheet(book(Control.EXAM, List.of()), List.of(grade(L1, ANNA, 5), grade(L3, ANNA, 5)));

        assertThat(sheet.results().get(ANNA).status()).isEqualTo(Status.INCOMPLETE);
        Reconcile plan = FinalsService.reconcile(sheet);
        List<ChecklistItemDto> checklist = FinalsService.checklist(new Loaded(sheet, columns(), List.of()), plan,
                Set.of(), TODAY);
        ChecklistItemDto blocker = checklist.getFirst();
        assertThat(blocker.code()).isEqualTo(FinalsService.FINALS_MISSING);
        assertThat(blocker.severity()).isEqualTo(Severity.BLOCKER);
        assertThat(blocker.studentIds()).containsExactly(ANNA, BOHDAN, VIRA, HLIB);
    }

    @Test
    void closingOpensUpdatesAndWithdrawsDebts() {
        Instant opened = Instant.parse("2026-12-21T10:00:00Z");
        List<DebtRow> debts = List.of(
                debt(BOHDAN, JournalDebts.Status.OPEN, JournalDebts.Reason.NOT_CERTIFIED, null),
                debt(VIRA, JournalDebts.Status.OPEN, JournalDebts.Reason.UNSATISFACTORY, 2),
                new DebtRow(UUID.randomUUID(), HLIB, JournalDebts.Status.LIQUIDATED, JournalDebts.Reason.UNSATISFACTORY,
                        2, opened, null, 1, 4, 4, LocalDate.of(2026, 12, 22), 3));
        List<Entry> cells = List.of(
                grade(L1, ANNA, 2), grade(L3, ANNA, 2),
                grade(L1, BOHDAN, 2), grade(L3, BOHDAN, 2),
                grade(L1, VIRA, 5), grade(L3, VIRA, 5),
                grade(L1, HLIB, 2), grade(L3, HLIB, 2));
        Sheet sheet = sheet(book(Control.CREDIT, debts), cells);

        Reconcile plan = FinalsService.reconcile(sheet);

        assertThat(plan.open()).containsOnlyKeys(ANNA);
        assertThat(plan.open().get(ANNA).reason()).isEqualTo(JournalDebts.Reason.NOT_CREDITED);
        assertThat(plan.update()).as("Богдан: тепер «нз» з оцінкою, а не «на»").hasSize(1);
        assertThat(plan.update().values().iterator().next().reason()).isEqualTo(JournalDebts.Reason.NOT_CREDITED);
        assertThat(plan.withdrawn()).as("Віра склала").containsExactly(debts.get(1).id());
        assertThat(plan.debtors()).as("Гліб уже перескладав").containsExactly(ANNA, BOHDAN);
        assertThat(sheet.results().get(HLIB).status()).isEqualTo(Status.RETAKEN);
        assertThat(sheet.results().get(HLIB).display()).isEqualTo("зар");
    }

    @Test
    void noSemesterControlOpensNoDebtAndWithdrawsOpenOnes() {
        List<DebtRow> debts = List.of(debt(ANNA, JournalDebts.Status.OPEN, JournalDebts.Reason.UNSATISFACTORY, 2));
        Sheet sheet = sheet(book(Control.NONE, debts), List.of(grade(L1, ANNA, 2), grade(L3, ANNA, 2)));

        Reconcile plan = FinalsService.reconcile(sheet);

        assertThat(plan.open()).isEmpty();
        assertThat(plan.debtors()).isEmpty();
        assertThat(plan.withdrawn()).containsExactly(debts.getFirst().id());
    }

    @Test
    void warnsAboutUnfilledPairsPairsAheadOverridesAndDebts() {
        List<Entry> cells = List.of(
                grade(L1, ANNA, 5), grade(L3, ANNA, 2),
                new Entry(FINAL, ANNA, 4, null, null, "Захистив курсову"),
                grade(L1, BOHDAN, 2), grade(L3, BOHDAN, 2),
                grade(L1, VIRA, 5), grade(L3, VIRA, 5),
                grade(L1, HLIB, 4), grade(L3, HLIB, 4));
        Sheet sheet = sheet(book(Control.CREDIT, List.of()), cells);
        Reconcile plan = FinalsService.reconcile(sheet);

        List<ChecklistItemDto> checklist = FinalsService.checklist(new Loaded(sheet, columns(), cells), plan,
                Set.of(L4), TODAY);

        assertThat(checklist).extracting(ChecklistItemDto::code).containsExactly(FinalsService.UNFILLED_PAIRS,
                FinalsService.OVERRIDES, FinalsService.DEBTS);
        assertThat(checklist).allMatch(item -> item.severity() == Severity.WARNING);
        assertThat(checklist.getFirst().columnIds()).as("L2 без записів; L4 скасовано").containsExactly(L2);
        assertThat(checklist.get(1).studentIds()).containsExactly(ANNA);
        assertThat(checklist.get(2).studentIds()).containsExactly(BOHDAN);

        List<ChecklistItemDto> early = FinalsService.checklist(new Loaded(sheet, columns(), cells), plan, Set.of(),
                LocalDate.of(2026, 10, 15));
        assertThat(early).extracting(ChecklistItemDto::code).contains(FinalsService.PAIRS_AHEAD);
    }

    @Test
    void theStateCountsDebtsAndShowsTheInheritedFormula() {
        List<DebtRow> debts = List.of(debt(ANNA, JournalDebts.Status.OPEN, JournalDebts.Reason.UNSATISFACTORY, 2),
                new DebtRow(UUID.randomUUID(), BOHDAN, JournalDebts.Status.LIQUIDATED,
                        JournalDebts.Reason.UNSATISFACTORY, 2, Instant.parse("2026-12-21T10:00:00Z"), null, 1, 3, 3,
                        TODAY, 1));
        Sheet sheet = sheet(book(Control.EXAM, debts), List.of());

        FinalsDtos.FinalsStateDto state = FinalsViews.state(sheet);

        assertThat(state.openDebts()).isEqualTo(1);
        assertThat(state.liquidatedDebts()).isEqualTo(1);
        assertThat(state.formula().scope()).isEqualTo(FormulaScope.COLLEGE);
        assertThat(state.formula().control()).isEqualTo(Control.EXAM);
        assertThat(state.formula().version()).isEqualTo(7);
        assertThat(state.closed()).isFalse();
    }

    private static Sheet sheet(BookRow book, List<Entry> cells) {
        return FinalsAssembler.compute(book, columns(), cells, configs(), List.of(ANNA, BOHDAN, VIRA, HLIB));
    }

    private static BookRow book(Control control, List<DebtRow> debts) {
        return new BookRow(GRADEBOOK, UUID.randomUUID(), UUID.randomUUID(), UUID.randomUUID(), END, GradeScale.FIVE,
                control, null, FinalFormula.DEFAULT, null, null, 3, 7, debts);
    }

    private static List<Column> columns() {
        return List.of(
                new Column(L1, ColumnKind.LESSON, ColumnState.ACTIVE, LocalDate.of(2026, 9, 10), true),
                new Column(L2, ColumnKind.LESSON, ColumnState.ACTIVE, LocalDate.of(2026, 10, 1), true),
                new Column(KP1, ColumnKind.CONTROL_PERIOD, ColumnState.ACTIVE, KP1_END, false),
                new Column(L3, ColumnKind.LESSON, ColumnState.ACTIVE, LocalDate.of(2026, 11, 10), true),
                new Column(L4, ColumnKind.LESSON, ColumnState.ACTIVE, LocalDate.of(2026, 11, 20), true),
                new Column(KP2, ColumnKind.CONTROL_PERIOD, ColumnState.ACTIVE, END, false),
                new Column(EXAM, ColumnKind.EXAM, ColumnState.ACTIVE, END, false),
                new Column(FINAL, ColumnKind.SEMESTER_FINAL, ColumnState.ACTIVE, END, false));
    }

    private static List<StoredConfig> configs() {
        return List.of(
                new StoredConfig(KP1, GRADEBOOK, UUID.randomUUID(), 1, "КП 1", false,
                        ControlPeriodSettings.defaults(START, KP1_END), 0, null),
                new StoredConfig(KP2, GRADEBOOK, UUID.randomUUID(), 2, "КП 2", false,
                        ControlPeriodSettings.defaults(KP1_END.plusDays(1), END), 0, null));
    }

    private static Entry grade(UUID column, UUID student, int grade) {
        return new Entry(column, student, grade, null, null, null);
    }

    private static DebtRow debt(UUID student, JournalDebts.Status status, JournalDebts.Reason reason,
                                Integer grade) {
        return new DebtRow(UUID.randomUUID(), student, status, reason, grade, Instant.parse("2026-12-21T10:00:00Z"),
                null, 0, null, null, null, 0);
    }
}
