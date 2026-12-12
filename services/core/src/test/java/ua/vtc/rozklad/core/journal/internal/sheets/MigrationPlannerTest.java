package ua.vtc.rozklad.core.journal.internal.sheets;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.time.LocalDate;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.OptionalInt;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;
import org.junit.jupiter.api.Test;
import ua.vtc.rozklad.contracts.LessonKind;
import ua.vtc.rozklad.core.contingent.StudentRef;
import ua.vtc.rozklad.core.journal.ColumnKind;
import ua.vtc.rozklad.core.journal.GradeScale;
import ua.vtc.rozklad.core.journal.SheetsColumnAdvisor;
import ua.vtc.rozklad.core.journal.internal.sheets.ColumnAligner.Placement;
import ua.vtc.rozklad.core.journal.internal.sheets.ColumnAligner.Status;
import ua.vtc.rozklad.core.journal.internal.sheets.MigrationModel.Target;
import ua.vtc.rozklad.core.journal.internal.sheets.MigrationPlanner.Analysis;
import ua.vtc.rozklad.core.journal.internal.sheets.MigrationPlanner.Cell;
import ua.vtc.rozklad.core.journal.internal.sheets.MigrationPlanner.CellPlan;
import ua.vtc.rozklad.core.journal.internal.sheets.MigrationPlanner.Context;
import ua.vtc.rozklad.core.journal.internal.sheets.MigrationPlanner.Existing;
import ua.vtc.rozklad.core.journal.internal.sheets.MigrationPlanner.Skip;

class MigrationPlannerTest {

    private static final LocalDate START = LocalDate.of(2026, 9, 1);
    private static final LocalDate END = LocalDate.of(2026, 12, 27);
    private static final LocalDate MON = LocalDate.of(2026, 9, 7);
    private static final LocalDate THU = LocalDate.of(2026, 9, 10);
    private static final UUID GROUP = UUID.randomUUID();
    private static final StudentRef A = new StudentRef(UUID.randomUUID(), "Вербовенко", "Олег", "Тарасович");
    private static final StudentRef B = new StudentRef(UUID.randomUUID(), "Ясновичук", "Марія", "Іванівна");
    private static final StudentRef C = new StudentRef(UUID.randomUUID(), "Лісодюк", "Ілля", "Петрович");
    private static final Target MON_2 = lesson(MON, 2, 0);
    private static final Target THU_1_SG1 = lesson(THU, 1, 1);
    private static final Target THU_1_SG2 = lesson(THU, 1, 2);
    private static final Target FUTURE = lesson(LocalDate.of(2026, 12, 7), 2, 0);

    private static final SheetsWorkbook WORKBOOK = new SheetsWorkbook(List.of(new SheetsWorkbook.Sheet("СТП", List.of(
            List.of("№", "ПІБ", "07.09", "10.09", "07.12", "Тема Квітобродець"),
            List.of("1", "Вербовенко Олег", "5", "4", "3", "5"),
            List.of("2", "Ясновичук Марія", "н", "7", "", "н"),
            List.of("3", "Лісодюк Ілля", "4", "3", "", "4"),
            List.of("4", "Вербовенко О.Т.", "", "5"),
            List.of("5", "Вербовеко Олег", "3")))));

    @Test
    void writesPlacedCellsAndSaysWhyTheOthersAreSkipped() {
        Map<String, Existing> existing = Map.of(MigrationPlanner.key(MON_2.id(), C.id()),
                new Existing(4, null, false, 0));
        Context context = context(existing, (student, date) -> !(student.equals(B.id()) && date.equals(MON)));
        Analysis analysis = MigrationPlanner.analyse(WORKBOOK, null, context, ColumnAligner.Mode.WITH_TIMETABLE);

        CellPlan plan = MigrationPlanner.cells(analysis, analysis.placements(),
                MigrationPlanner.defaultStudents(analysis.matches()), false, context);

        Map<UUID, List<Cell>> byStudent = plan.writes().stream().collect(Collectors.groupingBy(Cell::studentId));
        assertThat(byStudent.get(A.id())).extracting(Cell::columnId, Cell::grade)
                .containsExactlyInAnyOrder(org.assertj.core.groups.Tuple.tuple(MON_2.id(), 5),
                        org.assertj.core.groups.Tuple.tuple(THU_1_SG1.id(), 4));
        assertThat(byStudent.get(C.id())).extracting(Cell::columnId).containsExactly(THU_1_SG2.id());
        assertThat(plan.skipped()).containsEntry(Skip.NOT_MEMBER, 1)
                .containsEntry(Skip.INVALID, 1)
                .containsEntry(Skip.UNCHANGED, 1)
                .containsEntry(Skip.NOT_STARTED, 1)
                .containsEntry(Skip.DUPLICATE_CONFLICT, 1);
        assertThat(analysis.matches().get(3).mergedInto()).isEqualTo(1);
        assertThat(analysis.matches().get(4).level()).isEqualTo(StudentMatcher.Level.NONE);
    }

    @Test
    void aStudentWithoutASubgroupIsNotWrittenIntoASubgroupLesson() {
        Context context = new Context(GROUP, START, END, LocalDate.of(2026, 11, 20), GradeScale.FIVE,
                List.of(MON_2, THU_1_SG1, THU_1_SG2, FUTURE), List.of(A, B, C), (s, d) -> true,
                (student, date) -> OptionalInt.empty(), Set.of("н"), Map.of());
        Analysis analysis = MigrationPlanner.analyse(WORKBOOK, null, context, ColumnAligner.Mode.WITH_TIMETABLE);

        CellPlan plan = MigrationPlanner.cells(analysis, analysis.placements(),
                MigrationPlanner.defaultStudents(analysis.matches()), false, context);

        assertThat(plan.writes()).noneMatch(cell -> cell.columnId().equals(THU_1_SG1.id())
                || cell.columnId().equals(THU_1_SG2.id()));
        assertThat(plan.skipped().get(Skip.OTHER_SUBGROUP)).isPositive();
    }

    @Test
    void overwriteReplacesOtherValuesOnlyWhenAsked() {
        Map<String, Existing> existing = Map.of(MigrationPlanner.key(MON_2.id(), A.id()),
                new Existing(2, null, false, 3));
        Context context = context(existing, (s, d) -> true);
        Analysis analysis = MigrationPlanner.analyse(WORKBOOK, null, context, ColumnAligner.Mode.WITH_TIMETABLE);
        Map<Integer, UUID> students = MigrationPlanner.defaultStudents(analysis.matches());

        CellPlan kept = MigrationPlanner.cells(analysis, analysis.placements(), students, false, context);
        CellPlan replaced = MigrationPlanner.cells(analysis, analysis.placements(), students, true, context);

        assertThat(kept.skipped()).containsEntry(Skip.KEPT_EXISTING, 1);
        assertThat(replaced.overwrites()).isEqualTo(1);
        assertThat(replaced.states()).containsEntry("2:2", MigrationPlanner.CellState.OVERWRITE);
    }

    @Test
    void theAiRequestCarriesHeadersCountsAndGradeSamplesButNoStudentRow() {
        Context context = context(Map.of(), (s, d) -> true);
        Analysis analysis = MigrationPlanner.analyse(WORKBOOK, null, context, ColumnAligner.Mode.WITH_TIMETABLE);

        SheetsColumnAdvisor.Request request = MigrationPlanner.adviceRequest(analysis, context).orElseThrow();

        assertThat(request.columns()).hasSize(1);
        SheetsColumnAdvisor.ColumnSample sample = request.columns().getFirst();
        assertThat(sample.index()).isEqualTo(5);
        assertThat(sample.filled()).isEqualTo(3);
        assertThat(sample.values()).containsExactly("5", "н", "4");
        assertThat(request.toString()).doesNotContain("Вербовенко").doesNotContain("Ясновичук")
                .doesNotContain("Лісодюк");
        assertThat(request.lessons()).hasSize(3);
        assertThat(request.groupId()).isEqualTo(GROUP);
    }

    @Test
    void noAiRequestWhenEverythingIsPlaced() {
        SheetsWorkbook clean = new SheetsWorkbook(List.of(new SheetsWorkbook.Sheet("СТП", List.of(
                List.of("ПІБ", "07.09"), List.of("Вербовенко Олег", "5")))));
        Context context = context(Map.of(), (s, d) -> true);

        Analysis analysis = MigrationPlanner.analyse(clean, null, context, ColumnAligner.Mode.WITH_TIMETABLE);

        assertThat(MigrationPlanner.adviceRequest(analysis, context)).isEmpty();
    }

    @Test
    void picksTheNamedSheetAndRefusesAMissingOne() {
        Context context = context(Map.of(), (s, d) -> true);
        SheetsWorkbook two = new SheetsWorkbook(List.of(new SheetsWorkbook.Sheet("Інше", List.of(List.of("x"))),
                WORKBOOK.sheets().getFirst()));

        assertThat(MigrationPlanner.analyse(two, null, context, ColumnAligner.Mode.WITH_TIMETABLE).layout()
                .sheetName()).isEqualTo("СТП");
        assertThatThrownBy(() -> MigrationPlanner.analyse(two, "Немає", context, ColumnAligner.Mode.WITH_TIMETABLE))
                .isInstanceOf(SheetsImportException.class)
                .hasMessageContaining(SheetsImportException.LAYOUT_NOT_FOUND)
                .hasMessageContaining("Немає");
        assertThatThrownBy(() -> MigrationPlanner.analyse(two, "Інше", context, ColumnAligner.Mode.WITH_TIMETABLE))
                .isInstanceOf(SheetsImportException.class);
    }

    @Test
    void metricsHoldCountsOnly() {
        Context context = context(Map.of(), (s, d) -> true);
        Analysis analysis = MigrationPlanner.analyse(WORKBOOK, null, context, ColumnAligner.Mode.WITH_TIMETABLE);
        CellPlan plan = MigrationPlanner.cells(analysis, analysis.placements(),
                MigrationPlanner.defaultStudents(analysis.matches()), false, context);

        Map<String, Object> metrics = MigrationPlanner.metrics(analysis, plan, "OFF", 1, 0);

        assertThat(metrics.toString()).doesNotContain("Вербовенко").doesNotContain("Квітобродець");
        assertThat(metrics).containsEntry("rows", 5).containsEntry("aiAsked", 1);
        assertThat(analysis.placements()).filteredOn(p -> p.status() == Status.UNRESOLVED)
                .extracting(Placement::index).containsExactly(5);
    }

    private static Context context(Map<String, Existing> existing,
                                   java.util.function.BiPredicate<UUID, LocalDate> member) {
        Map<UUID, Integer> subgroups = new HashMap<>();
        subgroups.put(A.id(), 1);
        subgroups.put(B.id(), 1);
        subgroups.put(C.id(), 2);
        return new Context(GROUP, START, END, LocalDate.of(2026, 11, 20), GradeScale.FIVE,
                List.of(MON_2, THU_1_SG1, THU_1_SG2, FUTURE), List.of(A, B, C), member,
                (student, date) -> subgroups.containsKey(student) ? OptionalInt.of(subgroups.get(student))
                        : OptionalInt.empty(), Set.of("н", "в"), existing);
    }

    private static Target lesson(LocalDate date, int pair, int subgroup) {
        return new Target(UUID.randomUUID(), ColumnKind.LESSON, subgroup, date, pair, LessonKind.LECTURE, null, 0,
                true);
    }
}
