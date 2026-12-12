package ua.vtc.rozklad.core.journal.internal.sheets;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import ua.vtc.rozklad.contracts.LessonKind;
import ua.vtc.rozklad.core.journal.ColumnKind;
import ua.vtc.rozklad.core.journal.SheetsColumnAdvisor;
import ua.vtc.rozklad.core.journal.internal.sheets.ColumnAligner.Mode;
import ua.vtc.rozklad.core.journal.internal.sheets.ColumnAligner.Placement;
import ua.vtc.rozklad.core.journal.internal.sheets.ColumnAligner.Stats;
import ua.vtc.rozklad.core.journal.internal.sheets.ColumnAligner.Status;
import ua.vtc.rozklad.core.journal.internal.sheets.MigrationModel.Slot;
import ua.vtc.rozklad.core.journal.internal.sheets.MigrationModel.Target;

class ColumnAlignerTest {

    private static final LocalDate MON = LocalDate.of(2026, 9, 7);
    private static final LocalDate TUE = MON.plusDays(1);
    private static final LocalDate THU = MON.plusDays(3);
    private static final LocalDate SAT = MON.plusDays(5);
    private static final LocalDate NEXT_MON = MON.plusDays(7);

    private static final Slot MON_2 = slot(MON, 2, LessonKind.LECTURE);
    private static final Slot THU_1 = slot(THU, 1, LessonKind.PRACTICE);
    private static final Slot THU_3 = slot(THU, 3, LessonKind.LAB);
    private static final Slot NEXT_MON_2 = slot(NEXT_MON, 2, LessonKind.LECTURE);
    private static final List<Slot> SLOTS = List.of(MON_2, THU_1, THU_3, NEXT_MON_2);
    private static final Target KP1 = new Target(UUID.randomUUID(), ColumnKind.CONTROL_PERIOD, 0, null, null, null,
            "КП1", 10, true);
    private static final Target M1 = new Target(UUID.randomUUID(), ColumnKind.MODULE, 0, null, null, null, "М.1",
            11, true);

    @Test
    void sameDayColumnsGoToThatDaysPairsInOrderOrByTheNamedPair() {
        List<Placement> placed = align(List.of(column(2, "10.09", THU), column(3, "10.09", THU)));

        assertThat(placed).extracting(Placement::targetColumnId)
                .containsExactly(THU_1.representative().id(), THU_3.representative().id());
        assertThat(placed).extracting(Placement::status).containsOnly(Status.RULES);

        List<Placement> named = align(List.of(column(2, "10.09 (3)", THU), column(3, "10.09", THU)));
        assertThat(named).extracting(Placement::targetColumnId)
                .containsExactly(THU_3.representative().id(), THU_1.representative().id());
    }

    @Test
    void aSwappedPairGoesToTheFreeLessonNearbyAndACancelledOneStaysUnresolved() {
        List<Placement> placed = align(List.of(column(2, "08.09", TUE), column(3, "10.09", THU),
                column(4, "10.09", THU), column(5, "12.09", SAT), column(6, "14.09", NEXT_MON)));

        assertThat(placed.get(0).status()).isEqualTo(Status.TIMETABLE);
        assertThat(placed.get(0).targetColumnId()).isEqualTo(MON_2.representative().id());
        assertThat(placed.get(0).note()).contains("08.09").contains("07.09");
        assertThat(placed.get(3).status()).as("a Saturday pair that was cancelled").isEqualTo(Status.UNRESOLVED);
        assertThat(placed.get(3).targetColumnId()).isNull();
        assertThat(placed.get(4).targetColumnId()).isEqualTo(NEXT_MON_2.representative().id());
    }

    @Test
    void rulesOnlyModeLeavesTheSwapUnresolved() {
        List<Placement> placed = ColumnAligner.align(List.of(column(2, "08.09", TUE)), SLOTS, List.of(),
                Map.of(2, new Stats(10, 10)), Mode.RULES_ONLY);

        assertThat(placed.getFirst().status()).isEqualTo(Status.UNRESOLVED);
    }

    @Test
    void theLessonKindBreaksATie() {
        List<Placement> placed = align(List.of(column(2, "11.09 лаб", THU.plusDays(1))));

        assertThat(placed.getFirst().targetColumnId()).isEqualTo(THU_3.representative().id());
    }

    @Test
    void ownColumnsByOrdinalAndControlPeriodsOnlyAsASuggestion() {
        List<Placement> placed = ColumnAligner.align(List.of(
                header(2, "КП1"), header(3, "М.1"), header(4, "Л.р.1"), header(5, "Сем."), header(6, "Сер."),
                header(7, "№"), header(8, "Нотатки")), SLOTS, List.of(KP1, M1),
                Map.of(2, new Stats(5, 5), 3, new Stats(5, 5), 4, new Stats(5, 5), 5, new Stats(5, 5),
                        6, new Stats(5, 0), 7, new Stats(5, 5), 8, new Stats(5, 0)), Mode.WITH_TIMETABLE);

        assertThat(placed.get(0).status()).isEqualTo(Status.SKIPPED);
        assertThat(placed.get(0).targetColumnId()).isEqualTo(KP1.id());
        assertThat(placed.get(0).placed()).isFalse();
        assertThat(placed.get(1).status()).isEqualTo(Status.RULES);
        assertThat(placed.get(1).targetColumnId()).isEqualTo(M1.id());
        assertThat(placed.get(2).status()).as("no lab column in the gradebook").isEqualTo(Status.UNRESOLVED);
        assertThat(placed.subList(3, 7)).extracting(Placement::status).containsOnly(Status.SKIPPED);
    }

    @Test
    void anUnknownHeaderWithGradesIsUnresolved() {
        List<Placement> placed = ColumnAligner.align(List.of(header(2, "Тема 3")), SLOTS, List.of(),
                Map.of(2, new Stats(10, 9)), Mode.WITH_TIMETABLE);

        assertThat(placed.getFirst().status()).isEqualTo(Status.UNRESOLVED);
    }

    @Test
    void theAiMayOnlyUseFreeLessonsOfTheGradebook() {
        List<Placement> placed = ColumnAligner.align(List.of(column(2, "07.09", MON), header(3, "Тема 3"),
                header(4, "Тема 4"), header(5, "Тема 5")), SLOTS, List.of(),
                Map.of(2, new Stats(5, 5), 3, new Stats(5, 5), 4, new Stats(5, 5), 5, new Stats(5, 5)),
                Mode.WITH_TIMETABLE);
        SheetsColumnAdvisor.Advice advice = new SheetsColumnAdvisor.Advice(false, List.of(
                new SheetsColumnAdvisor.ColumnAdvice(3, SheetsColumnAdvisor.Kind.LESSON, THU, 1, 0.95),
                new SheetsColumnAdvisor.ColumnAdvice(4, SheetsColumnAdvisor.Kind.LESSON, MON, 2, 0.9),
                new SheetsColumnAdvisor.ColumnAdvice(5, SheetsColumnAdvisor.Kind.LESSON, SAT, 1, 0.9),
                new SheetsColumnAdvisor.ColumnAdvice(2, SheetsColumnAdvisor.Kind.IGNORE, null, null, 0.9)),
                List.of());

        List<Placement> after = ColumnAligner.withAdvice(placed, advice, SLOTS);

        assertThat(after.get(0).status()).as("placed by the rules: the AI is not asked").isEqualTo(Status.RULES);
        assertThat(after.get(1).status()).isEqualTo(Status.AI);
        assertThat(after.get(1).targetColumnId()).isEqualTo(THU_1.representative().id());
        assertThat(after.get(1).confidence()).isEqualTo(0.9);
        assertThat(after.get(2).status()).as("lesson already taken").isEqualTo(Status.UNRESOLVED);
        assertThat(after.get(3).status()).as("not a lesson of the gradebook").isEqualTo(Status.UNRESOLVED);
    }

    private static List<Placement> align(List<SheetLayout.Column> columns) {
        Map<Integer, Stats> stats = new java.util.HashMap<>();
        columns.forEach(c -> stats.put(c.index(), new Stats(10, 10)));
        return ColumnAligner.align(columns, SLOTS, List.of(), stats, Mode.WITH_TIMETABLE);
    }

    private static SheetLayout.Column column(int index, String header, LocalDate date) {
        return new SheetLayout.Column(index, header, HeaderNormaliser.read(header), date);
    }

    private static SheetLayout.Column header(int index, String header) {
        return new SheetLayout.Column(index, header, HeaderNormaliser.read(header), null);
    }

    private static Slot slot(LocalDate date, int pair, LessonKind kind) {
        return new Slot(date, pair, kind, List.of(new Target(UUID.randomUUID(), ColumnKind.LESSON, 0, date, pair, kind,
                null, 0, true)));
    }
}
