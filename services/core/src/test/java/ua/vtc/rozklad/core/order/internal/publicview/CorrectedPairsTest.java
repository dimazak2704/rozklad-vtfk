package ua.vtc.rozklad.core.order.internal.publicview;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.stream.IntStream;
import java.util.stream.Stream;
import org.junit.jupiter.api.Test;
import org.springframework.test.util.ReflectionTestUtils;
import ua.vtc.rozklad.contracts.ChangeKind;
import ua.vtc.rozklad.contracts.OrderRowType;
import ua.vtc.rozklad.core.order.internal.publicview.CorrectedPairs.Row;
import ua.vtc.rozklad.core.order.internal.publicview.PublicChangesDto.ChangeView;
import ua.vtc.rozklad.core.order.internal.publicview.PublicChangesDto.Side;
import ua.vtc.rozklad.core.substitution.Change;
import ua.vtc.rozklad.core.timetable.Lesson;
import ua.vtc.rozklad.core.timetable.LessonOrigin;

/** What the public list says about a pair that corrections changed again; names as on the page, ids by name. */
class CorrectedPairsTest {

    private static final LocalDate DAY = LocalDate.of(2026, 11, 20);
    private static final UUID GROUP = UUID.randomUUID();

    private final List<Row> rows = new ArrayList<>();
    private final List<Lesson> created = new ArrayList<>();
    /** Lessons of the second subgroup whose change has no row of its own. */
    private final List<Lesson> withoutRow = new ArrayList<>();
    private final Map<UUID, String> roomNames = new HashMap<>();

    @Test
    void severalReplacementsAreOneAgainstTheTimetable() {
        Lesson first = replaced(timetable(), "СП Ординський 208", "КМ Колесник 14");
        Lesson second = replaced(first, "КМ Колесник 14", "СТП Кренцін 14");
        replaced(second, "СТП Кренцін 14", "КМ Колесник 14");

        assertThat(shown()).containsExactly("REPLACEMENT СП Ординський → КМ Колесник ауд. 14");
    }

    @Test
    void anotherRoomOfASubstitutionKeepsTheSubstitution() {
        Lesson first = replaced(timetable(), "СП Ординський 208", "КМ Колесник 14");
        moved(first, "КМ Колесник 14", "301");

        assertThat(shown()).containsExactly("REPLACEMENT СП Ординський → КМ Колесник ауд. 301");
    }

    @Test
    void aRoomChangedTwiceNamesTheRoomOfTheTimetable() {
        Lesson first = moved(timetable(), "КМ Колесник 14", "301");
        moved(first, "КМ Колесник 301", "302");

        assertThat(shown()).containsExactly("ROOM_CHANGE КМ Колесник →  ауд. 302 замість 14");
    }

    @Test
    void aPairThatGotEverythingBackHasNoRow() {
        Lesson replaced = replaced(timetable(), "СП Ординський 208", "КМ Колесник 14");
        replaced(replaced, "КМ Колесник 14", "СП Ординський 208");
        Lesson room = moved(timetable(), "ДК Паламарчук 5", "6");
        moved(room, "ДК Паламарчук 6", "5");

        assertThat(shown()).isEmpty();
    }

    /** Whatever brought the lesson back to its teacher, a new room is all that differs from the timetable. */
    @Test
    void aLessonGivenBackInAnotherRoomIsOnlyARoomChange() {
        Lesson first = replaced(timetable(), "СП Ординський 208", "КМ Колесник 14");
        replaced(first, "КМ Колесник 14", "СП Ординський 14");

        assertThat(shown()).containsExactly("ROOM_CHANGE СП Ординський →  ауд. 14 замість 208");
    }

    @Test
    void aLessonGivenBackAndThenMovedToAnotherRoomIsOnlyARoomChange() {
        Lesson first = replaced(timetable(), "СП Ординський 208", "КМ Колесник 14");
        Lesson back = replaced(first, "КМ Колесник 14", "СП Ординський 208");
        moved(back, "СП Ординський 208", "301");

        assertThat(shown()).containsExactly("ROOM_CHANGE СП Ординський →  ауд. 301 замість 208");
    }

    /** As in the row of a plain room change: the subgroup is in the note, not at the teacher («(п.)» of the order). */
    @Test
    void aLessonOfASubgroupGivenBackInAnotherRoomNamesTheTeacherWithoutTheMark() {
        Lesson first = replaced(timetable(), "Ін.мова Крисак 304", "Ін.мова Харченко 14", 1, "1 підгрупа");
        Row printed = rows.removeLast();
        rows.add(new Row(printed.groupCode(), printed.change(), view(OrderRowType.REPLACEMENT,
                new Side("Ін.мова", "Крисак (п.)"), printed.view().to(), "14", "1 підгрупа")));
        replaced(first, "Ін.мова Харченко 14", "Ін.мова Крисак 14", 1, "1 підгрупа");

        assertThat(shown()).containsExactly("ROOM_CHANGE Ін.мова Крисак →  ауд. 14 замість 304");
        assertThat(lastState()).extracting(ChangeView::subgroupNote).containsExactly("1 підгрупа");
    }

    @Test
    void aSubstitutionCancelledLaterCancelsTheLessonOfTheTimetable() {
        Lesson first = replaced(timetable(), "СП Ординський 208", "КМ Колесник 14");
        cancelled(first, "КМ Колесник 14");

        assertThat(shown()).containsExactly("CANCELLATION СП Ординський → Пари не буде");
    }

    @Test
    void aCancelledPairGivenBackIsOnlyTheAdditionalOne() {
        cancelled(timetable(), "Матем. Стахова 307");
        additional("Матем. Стахова 307");

        assertThat(shown()).containsExactly("ADDITIONAL ДОДАТКОВО → Матем. Стахова ауд. 307");
    }

    @Test
    void aPairCancelledAgainAfterItWasGivenBackIsOneCancelledPair() {
        cancelled(timetable(), "Матем. Стахова 307");
        cancelled(additional("Матем. Стахова 307"), "Матем. Стахова 307");
        cancelled(additional("Матем. Овчар 210"), "Матем. Овчар 210");

        assertThat(shown()).as("the last decision").containsExactly("CANCELLATION Матем. Овчар → Пари не буде");
    }

    /** The order prints new rooms after the main table: a room row says nothing about when the pair was cancelled. */
    @Test
    void theRoomRowOfTheFirstCancellationDoesNotMakeItTheLast() {
        Lesson inAnotherRoom = moved(timetable(), "Матем. Стахова 307", "301");
        Row room = rows.removeLast();
        cancelled(inAnotherRoom, "Матем. Стахова 301");
        cancelled(additional("Матем. Овчар 210"), "Матем. Овчар 210");
        rows.add(room);

        assertThat(shown()).containsExactly("CANCELLATION Матем. Овчар → Пари не буде");
    }

    @Test
    void cancelledPairsOfAnotherSubgroupOrDisciplineKeepTheirRows() {
        cancelled(timetable(), "Ін.мова Крисак 304", 1);
        cancelled(timetable(), "Ін.мова Харченко 305", 2);
        cancelled(additional("Фізика Овчар 210"), "Фізика Овчар 210");

        assertThat(shown()).hasSize(3);
    }

    /** The order prints a move in two rows of one change: the pair it fills and the pair it leaves. */
    @Test
    void aMovedPairCancelledLaterIsOneRowInItsNewPair() {
        Lesson moved = swapped(timetable(), "СТП Кренцін 208", timetable(), "НДЕКСМ Непийвода 6");
        cancelled(moved, "НДЕКСМ Непийвода 208");

        assertThat(shownWithPairs()).containsExactly("2: CANCELLATION СТП Кренцін → Пари не буде",
                "5: CANCELLATION НДЕКСМ Непийвода → Пари не буде");
    }

    @Test
    void aMovedPairWithAnotherRoomOrTeacherIsOneRowInItsNewPair() {
        Lesson moved = moved(swapped(timetable(), "СТП Кренцін 208", timetable(), "НДЕКСМ Непийвода 6"),
                "НДЕКСМ Непийвода 208", "301");

        assertThat(shownWithPairs()).containsExactly("2: REPLACEMENT СТП Кренцін → НДЕКСМ Непийвода ауд. 301",
                "5: CANCELLATION НДЕКСМ Непийвода → Пари не буде");

        replaced(moved, "НДЕКСМ Непийвода 301", "СТП Кренцін 208");

        assertThat(shownWithPairs()).as("pair 2 is as in the timetable, pair 5 is still free")
                .containsExactly("5: CANCELLATION НДЕКСМ Непийвода → Пари не буде");
    }

    /** The substitute of pair 5 moved to pair 2: the timetable knows neither the substitute nor pair 5 without it. */
    @Test
    void aSubstitutionMovedAwayCancelsTheLessonOfTheTimetable() {
        Lesson atFive = replaced(timetable(), "КМ Колесник 14", "НДЕКСМ Непийвода 14", 0, null, 5);
        swapped(timetable(), "СТП Кренцін 208", atFive, "НДЕКСМ Непийвода 14");

        assertThat(shownWithPairs()).containsExactly("5: CANCELLATION КМ Колесник → Пари не буде",
                "2: REPLACEMENT СТП Кренцін → НДЕКСМ Непийвода ауд. 208");
    }

    @Test
    void anotherDisciplineInACancelledPairLeavesBothRows() {
        cancelled(timetable(), "Матем. Стахова 307");
        additional("Фізика Овчар 210");

        assertThat(shown()).containsExactly("CANCELLATION Матем. Стахова → Пари не буде",
                "ADDITIONAL ДОДАТКОВО → Фізика Овчар ауд. 210");
    }

    @Test
    void anAdditionalPairStaysAdditionalWithItsLastTeacherAndSaysWhenItIsCancelled() {
        Lesson extra = additional("Матем. Стахова 307");
        Lesson other = replaced(extra, "Матем. Стахова 307", "Матем. Овчар 307");

        assertThat(shown()).containsExactly("ADDITIONAL ДОДАТКОВО → Матем. Овчар ауд. 307");

        cancelled(other, "Матем. Овчар 307");

        assertThat(shown()).containsExactly("CANCELLATION Матем. Овчар → Пари не буде");
    }

    /** The row stands for both subgroups, the correction is about one: neither may disappear. */
    @Test
    void aRowOfBothSubgroupsKeepsTheRowsAfterIt() {
        Lesson first = replaced(timetable(), "Ін.мова Крисак 304", "Ін.мова Харченко 304", 1, null);
        replaced(first, "Ін.мова Харченко 304", "Ін.мова Михальчук 304", 1, "1 підгрупа");

        assertThat(shown()).hasSize(2);
    }

    /** The absent teacher came back: the pair for both subgroups is off, then each subgroup gets its own again. */
    @Test
    void aMergeWhosePairWasCancelledLaterHasNoRow() {
        Lesson merged = merged("Ін.мова Прокопчук 9", "Ін.мова Можаровська 12");
        cancelled(merged, "Ін.мова Можаровська 12");
        assertThat(shown()).containsExactly("CANCELLATION Ін.мова Можаровська → Пари не буде");

        additional("Ін.мова Можаровська 12", 1);
        assertThat(shown()).as("subgroup 2 still has no pair").containsExactly(
                "CANCELLATION Ін.мова Можаровська → Пари не буде", "ADDITIONAL ДОДАТКОВО → Ін.мова Можаровська ауд. 12");
        additional("Ін.мова Прокопчук 9", 2);
        assertThat(shown()).containsExactly("ADDITIONAL ДОДАТКОВО → Ін.мова Можаровська ауд. 12",
                "ADDITIONAL ДОДАТКОВО → Ін.мова Прокопчук ауд. 9");
    }

    @Test
    void aMergedPairGivenBackToTheSubgroupsAndCancelledAgainHasNoRowOfItsOwn() {
        cancelled(merged("Ін.мова Прокопчук 9", "Ін.мова Можаровська 12"), "Ін.мова Можаровська 12");
        Lesson first = additional("Ін.мова Можаровська 12", 1);
        Lesson second = additional("Ін.мова Прокопчук 9", 2);

        cancelled(first, "Ін.мова Можаровська 12", 1);
        assertThat(shown()).containsExactly("CANCELLATION Ін.мова Можаровська → Пари не буде",
                "ADDITIONAL ДОДАТКОВО → Ін.мова Прокопчук ауд. 9");
        cancelled(second, "Ін.мова Прокопчук 9", 2);
        assertThat(shown()).containsExactly("CANCELLATION Ін.мова Можаровська → Пари не буде",
                "CANCELLATION Ін.мова Прокопчук → Пари не буде");
    }

    /** The order prints the additional pairs of both subgroups as one row, without the change of the second one. */
    @Test
    void aMergedPairGivenBackToBothSubgroupsInOneRowIsNotCancelled() {
        Lesson merged = merged("Ін.мова Прокопчук 9", "Ін.мова Можаровська 12");
        cancelled(merged, "Ін.мова Можаровська 12");
        Lesson first = additionalOfBothSubgroups("Ін.мова Можаровська/Прокопчук 12/9");
        assertThat(shown()).containsExactly("ADDITIONAL ДОДАТКОВО → Ін.мова Можаровська/Прокопчук ауд. 12/9");

        // merged and cancelled once more: now there is no pair again
        cancelled(merged(first, "Ін.мова Прокопчук 9", "Ін.мова Можаровська 12"), "Ін.мова Можаровська 12");
        assertThat(shown()).containsOnlyOnce("CANCELLATION Ін.мова Можаровська → Пари не буде");
    }

    @Test
    void aCancelledPairGivenBackToBothSubgroupsStaysGivenBackWhenTheyAreMerged() {
        cancelled(timetable(), "Ін.мова Крисак 304");
        Lesson first = additionalOfBothSubgroups("Ін.мова Можаровська/Прокопчук 12/9");
        merged(first, "Ін.мова Прокопчук 9", "Ін.мова Можаровська 12");

        assertThat(shown()).hasSize(2).noneMatch(row -> row.startsWith("CANCELLATION"));
    }

    @Test
    void additionalPairsOfTheSubgroupsMergedAndCancelledSayThatThereIsNoPair() {
        Lesson first = additional("Ін.мова Можаровська 12", 1);
        Lesson second = additional("Ін.мова Прокопчук 9", 2);
        cancelled(merged(second, first, "Ін.мова Прокопчук 9", "Ін.мова Можаровська 12"), "Ін.мова Можаровська 12");

        assertThat(shown()).containsOnlyOnce("CANCELLATION Ін.мова Можаровська → Пари не буде");
    }

    /** One subgroup got another teacher before the merge: the row of both is still where the cancelled pair came from. */
    @Test
    void anAdditionalPairOfBothSubgroupsChangedMergedAndCancelledDoesNotTakePlace() {
        Lesson first = additionalOfBothSubgroups("Ін.мова Можаровська/Прокопчук 12/9");
        Lesson other = replaced(first, "Ін.мова Можаровська 12", "Ін.мова Крисак 304", 1, "1 підгрупа");
        cancelled(merged(other, "Ін.мова Прокопчук 9", "Ін.мова Крисак 304"), "Ін.мова Крисак 304");

        assertThat(shown()).containsOnlyOnce("CANCELLATION Ін.мова Крисак → Пари не буде");
    }

    /** The order prints the cancelled pairs of both subgroups, and the returned ones, as one row each. */
    @Test
    void pairsOfBothSubgroupsCancelledAndGivenBackHaveNoCancellation() {
        Lesson first = lesson(1);
        cancelledForBothSubgroups(first, "Ін.мова Можаровська/Прокопчук 12/9");
        assertThat(shown()).containsExactly("CANCELLATION Ін.мова Можаровська/Прокопчук → Пари не буде");

        Lesson back = additional("Ін.мова Можаровська 12", 1);
        assertThat(shown()).as("subgroup 2 still has no pair").hasSize(2);
        back.cancel();
        rows.removeLast();
        additionalOfBothSubgroups("Ін.мова Можаровська/Прокопчук 12/9");
        assertThat(shown()).containsExactly("ADDITIONAL ДОДАТКОВО → Ін.мова Можаровська/Прокопчук ауд. 12/9");
    }

    /** Both subgroups moved from pair 5 to pair 2: one row says that the lesson left pair 5. */
    @Test
    void thePairBothSubgroupsLeftIsCancelledUntilTheSameDisciplineIsBack() {
        swapped(timetable(), "КМ Колесник 14", timetable(), "Ін.мова Можаровська/Прокопчук 12");
        Change ofFirst = change(ChangeKind.SWAP, 1);
        ofFirst.setOriginal(UUID.randomUUID(), id("КМ", 0), null, null);
        ofFirst.setSwapLessonId(UUID.randomUUID());
        ofFirst.setReplacement(id("Ін.мова", 0), null, null);
        rows.removeLast();
        rows.add(new Row("4КІ2", ofFirst, view(5, OrderRowType.CANCELLATION, side("Ін.мова Можаровська/Прокопчук 12"),
                new Side("Пари не буде", null), null, null)));
        String left = "5: CANCELLATION Ін.мова Можаровська/Прокопчук → Пари не буде";

        withoutRow.add(inPairFive("КМ"));
        assertThat(shownWithPairs()).as("another discipline is not the lost one").contains(left);
        withoutRow.clear();
        withoutRow.add(inPairFive("Ін.мова"));
        assertThat(shownWithPairs()).doesNotContain(left);
    }

    private static Lesson inPairFive(String discipline) {
        Lesson lesson = new Lesson(UUID.randomUUID(), DAY, 5, GROUP, 0, id(discipline, 0), LessonOrigin.CHANGE);
        lesson.setChangeId(UUID.randomUUID());
        return lesson;
    }

    @Test
    void anAdditionalPairOfBothSubgroupsCancelledForBothIsOnlyCancelled() {
        Lesson first = additionalOfBothSubgroups("Ін.мова Можаровська/Прокопчук 12/9");
        withoutRow.forEach(Lesson::cancel);
        cancelledForBothSubgroups(first, "Ін.мова Можаровська/Прокопчук 12/9");

        assertThat(shown()).containsExactly("CANCELLATION Ін.мова Можаровська/Прокопчук → Пари не буде");
    }

    @Test
    void theSecondSubgroupOfAnAdditionalRowCancelledLaterSaysSo() {
        cancelled(timetable(), "Ін.мова Крисак 304");
        additionalOfBothSubgroups("Ін.мова Можаровська/Прокопчук 12/9");
        cancelled(withoutRow.getFirst(), "Ін.мова Прокопчук 9", 2);

        assertThat(shown()).containsExactly("ADDITIONAL ДОДАТКОВО → Ін.мова Можаровська/Прокопчук ауд. 12/9",
                "CANCELLATION Ін.мова Прокопчук → Пари не буде");
    }

    @Test
    void aSubgroupOfASplitPairThatWasCancelledSaysSo() {
        List<Lesson> parts = split("СП Ординський 208", "Ін.мова Можаровська 12");
        cancelled(parts.getFirst(), "Ін.мова Можаровська 12", 1);

        assertThat(shown()).containsExactly("REPLACEMENT СП Ординський → Ін.мова Можаровська ауд. 12",
                "CANCELLATION Ін.мова Можаровська → Пари не буде");
    }

    @Test
    void aSplitPairMergedAndCancelledSaysThatThereIsNoPair() {
        List<Lesson> parts = split("СП Ординський 208", "Ін.мова Можаровська 12");
        cancelled(merged(parts.getLast(), parts.getFirst(), "Ін.мова Прокопчук 9", "Ін.мова Можаровська 12"),
                "Ін.мова Можаровська 12");

        assertThat(shown()).containsExactly("REPLACEMENT СП Ординський → Ін.мова Можаровська ауд. 12",
                "CANCELLATION Ін.мова Можаровська → Пари не буде");
    }

    /** The row names the lesson of the timetable, so only that lesson gives the pair back. */
    @Test
    void aReplacedAndCancelledPairComesBackWithItsOwnDisciplineOnly() {
        Lesson other = replaced(timetable(), "СП Ординський 208", "КМ Колесник 14");
        cancelled(other, "КМ Колесник 14");
        List<Row> before = List.copyOf(rows);

        additionalOfBothSubgroups("КМ Колесник/Кренцін 14/301");
        assertThat(shown()).containsExactly("CANCELLATION СП Ординський → Пари не буде",
                "ADDITIONAL ДОДАТКОВО → КМ Колесник/Кренцін ауд. 14/301");

        rows.retainAll(before);
        additionalOfBothSubgroups("СП Ординський/Кренцін 208/301");
        assertThat(shown()).containsExactly("ADDITIONAL ДОДАТКОВО → СП Ординський/Кренцін ауд. 208/301");
    }

    @Test
    void otherPairsOfBothSubgroupsDoNotGiveTheCancelledOneBack() {
        cancelled(timetable(), "Ін.мова Можаровська 12");
        additionalOfBothSubgroups("КМ Колесник/Кренцін 14/301");

        assertThat(shown()).hasSize(2);
    }

    @Test
    void aMergeWhosePairWentToAnotherTeacherHasNoRow() {
        Lesson merged = merged("Ін.мова Прокопчук 9", "Ін.мова Можаровська 12");
        replaced(merged, "Ін.мова Можаровська 12", "Ін.мова Крисак 304");

        assertThat(shown()).containsExactly("REPLACEMENT Ін.мова Можаровська → Ін.мова Крисак ауд. 304");
    }

    @Test
    void aMergeWhosePairOnlyMovedToAnotherRoomKeepsItsRow() {
        Lesson merged = merged("Ін.мова Прокопчук 9", "Ін.мова Можаровська 12");
        moved(merged, "Ін.мова Можаровська 12", "14");

        assertThat(shown()).hasSize(2);
    }

    /** The second step gives the pair back to the teacher and the room of the merge: the merge is in force again. */
    @Test
    void aMergeThatGotItsPairBackKeepsItsRow() {
        Lesson merged = merged("Ін.мова Прокопчук 9", "Ін.мова Можаровська 12");
        List<String> withTheMergeOnly = shown();
        Lesson another = replaced(merged, "Ін.мова Можаровська 12", "Ін.мова Крисак 304");
        Lesson back = replaced(another, "Ін.мова Крисак 304", "Ін.мова Можаровська 12");

        assertThat(shown()).isEqualTo(withTheMergeOnly).hasSize(1);
        cancelled(back, "Ін.мова Можаровська 12");
        assertThat(shown()).containsExactly("CANCELLATION Ін.мова Можаровська → Пари не буде");
    }

    /** A pair divided into subgroups made two lessons: a later change of one of them is a row of its own. */
    @Test
    void aSplitPairKeepsTheRowsAfterIt() {
        moved(split("СП Ординський 208", "Ін.мова Крисак 304").getFirst(), "Ін.мова Крисак 304", "305");

        assertThat(shown()).hasSize(2);
    }

    @Test
    void rowsOfPaperOrdersAreLeftAsTheyAre() {
        rows.add(new Row("4КІ2", null, view(OrderRowType.REPLACEMENT, side("СП Ординський 208"),
                side("КМ Колесник 14"), "14", null)));

        assertThat(shown()).containsExactly("REPLACEMENT СП Ординський → КМ Колесник ауд. 14");
    }

    /** The block takes the lesson of the substitution: only the block takes place. The order prints both. */
    @Test
    void aSubstitutionUnderALaterBlockHasNoRow() {
        Lesson first = replaced(timetable(), "КБ Непийвода 208", "СТП Кренцін 14");
        block(1, 3, 0, moved(first, "СТП Кренцін 14", "301"));

        assertThat(shownWithPairs()).containsExactly("1-3: BLOCK СТП Кренцін →  ауд. 110");
    }

    /** The pair a moved lesson came from is outside the block and still free. */
    @Test
    void aMovedPairUnderALaterBlockKeepsTheRowOfThePairItLeft() {
        block(1, 3, 0, swapped(timetable(), "СТП Кренцін 208", timetable(), "НДЕКСМ Непийвода 6"));

        assertThat(shownWithPairs()).containsExactly("5: CANCELLATION НДЕКСМ Непийвода → Пари не буде",
                "1-3: BLOCK СТП Кренцін →  ауд. 110");
    }

    @Test
    void aBlockKeepsThePairsALaterBlockLeftToIt() {
        List<Lesson> first = block(1, 4, 0);
        block(2, 3, 0, first.get(1), first.get(2));

        assertThat(shownWithPairs()).containsExactly("1: BLOCK СТП Кренцін →  ауд. 110",
                "4: BLOCK СТП Кренцін →  ауд. 110", "2-3: BLOCK СТП Кренцін →  ауд. 110");
    }

    /** The earlier block covers the pair too, but it was the substitution that replaced its lesson. */
    @Test
    void aPairOfABlockReplacedLaterIsNotHiddenByAnEarlierBlock() {
        List<Lesson> first = block(1, 3, 0);
        List<Lesson> second = block(1, 3, 0, first.toArray(Lesson[]::new));
        second.get(1).cancel();
        replaced(second.get(1), "СТП Кренцін 110", "КБ Непийвода 14");

        assertThat(shownWithPairs()).containsExactly("1-3: BLOCK СТП Кренцін →  ауд. 110",
                "2: REPLACEMENT СТП Кренцін → КБ Непийвода ауд. 14");
    }

    @Test
    void aSplitPairUnderALaterBlockHasNoRow() {
        Lesson first = replaced(timetable(), "СП Ординський 208", "Ін.мова Крисак 304");
        Lesson second = lesson(2);
        second.setChangeId(first.getChangeId());
        created.add(second);
        block(1, 2, 0, first, second);

        assertThat(shownWithPairs()).containsExactly("1-2: BLOCK СТП Кренцін →  ауд. 110");
    }

    /** The row stands for both subgroups, the block is for one of them: the other one's pair takes place. */
    @Test
    void aRowOfBothSubgroupsStaysNextToABlockOfOneSubgroup() {
        block(2, 2, 1, replaced(timetable(), "Ін.мова Крисак 304", "Ін.мова Харченко 304", 1, null));

        assertThat(shown()).hasSize(2);
    }

    /** Cancelled for another reason: a block of other pairs or of another subgroup has not taken the lesson. */
    @Test
    void aBlockElsewhereHidesNothing() {
        replaced(timetable(), "Ін.мова Крисак 304", "Ін.мова Харченко 304", 1, "1 підгрупа").cancel();
        block(3, 4, 0);
        block(2, 2, 2);

        assertThat(shown()).hasSize(3);
    }

    private List<String> shown() {
        return lastState().stream().map(view -> "%s %s → %s%s%s".formatted(
                view.rowType(), text(view.from()), text(view.to()), view.room() == null ? "" : " ауд. " + view.room(),
                view.previousRoom() == null ? "" : " замість " + view.previousRoom())).toList();
    }

    private List<ChangeView> lastState() {
        List<Lesson> standing = Stream.concat(created.stream(), withoutRow.stream()).filter(Lesson::isScheduled).toList();
        return CorrectedPairs.lastState(rows, created, standing, roomNames::get).stream().map(Row::view).toList();
    }

    private List<String> shownWithPairs() {
        List<String> pairs = lastState().stream().map(ChangeView::pairLabel).toList();
        List<String> texts = shown();
        return IntStream.range(0, texts.size()).mapToObj(index -> pairs.get(index) + ": " + texts.get(index)).toList();
    }

    private static String text(Side side) {
        return side.discipline() == null ? "" : side.discipline() + (side.teacher() == null ? "" : " " + side.teacher());
    }

    private static Lesson timetable() {
        return lesson(0);
    }

    private static Lesson lesson(int subgroup) {
        return lesson(subgroup, UUID.randomUUID());
    }

    private static Lesson lesson(int subgroup, UUID disciplineId) {
        return new Lesson(UUID.randomUUID(), DAY, 2, GROUP, subgroup, disciplineId, LessonOrigin.CHANGE);
    }

    private Lesson replaced(Lesson lesson, String from, String to) {
        return replaced(lesson, from, to, 0, null);
    }

    private Lesson replaced(Lesson lesson, String from, String to, int subgroup, String note) {
        return replaced(lesson, from, to, subgroup, note, 2);
    }

    /** Texts are «discipline teacher room». */
    private Lesson replaced(Lesson lesson, String from, String to, int subgroup, String note, int pair) {
        roomNames.put(id(from, 2), from.split(" ")[2]);
        lesson.cancel();
        Change change = change(ChangeKind.REPLACE_DISCIPLINE, subgroup, pair);
        change.setOriginal(lesson.getId(), id(from, 0), id(from, 1), id(from, 2));
        change.setReplacement(id(to, 0), id(to, 1), id(to, 2));
        return add(change, view(pair, OrderRowType.REPLACEMENT, side(from), side(to), to.split(" ")[2], note));
    }

    /** Each subgroup gets a teacher of its own: one change, two lessons. */
    private List<Lesson> split(String from, String to) {
        Lesson first = replaced(timetable(), from, to);
        rows.getLast().change().setSecondSubgroup(UUID.randomUUID(), UUID.randomUUID());
        Lesson second = lesson(2, id(to, 0));
        second.setChangeId(first.getChangeId());
        created.add(second);
        return List.of(first, second);
    }

    /** The lesson of pair 5 goes to pair 2 and takes the room of the lesson it replaces there. */
    private Lesson swapped(Lesson lesson, String from, Lesson moved, String to) {
        lesson.cancel();
        moved.cancel();
        Change change = change(ChangeKind.SWAP, 0);
        change.setOriginal(lesson.getId(), id(from, 0), id(from, 1), id(from, 2));
        change.setSwapLessonId(moved.getId());
        change.setReplacement(id(to, 0), id(to, 1), null);
        Lesson created = add(change, view(OrderRowType.REPLACEMENT, side(from), side(to), from.split(" ")[2], null));
        rows.add(new Row("4КІ2", change, view(5, OrderRowType.CANCELLATION, side(to), new Side("Пари не буде", null),
                null, null)));
        return created;
    }

    private Lesson moved(Lesson lesson, String from, String room) {
        lesson.cancel();
        Change change = change(ChangeKind.ROOM_CHANGE, 0);
        change.setOriginal(lesson.getId(), id(from, 0), id(from, 1), id(from, 2));
        change.setReplacement(null, null, UUID.nameUUIDFromBytes(room.getBytes()));
        return add(change, new ChangeView("2", OrderRowType.ROOM_CHANGE, side(from), null, new Side(null, null), room,
                null, 60, from.split(" ")[2]));
    }

    private void cancelled(Lesson lesson, String from) {
        cancelled(lesson, from, 0);
    }

    private void cancelled(Lesson lesson, String from, int subgroup) {
        lesson.cancel();
        Change change = change(ChangeKind.CANCEL, subgroup);
        change.setOriginal(lesson.getId(), id(from, 0), id(from, 1), id(from, 2));
        rows.add(new Row("4КІ2", change, view(OrderRowType.CANCELLATION, side(from), new Side("Пари не буде", null),
                null, subgroup == 0 ? null : subgroup + " підгрупа")));
    }

    /** One row for both subgroups; its change is about the lesson of the first one. */
    private void cancelledForBothSubgroups(Lesson first, String from) {
        cancelled(first, from, 1);
        Row printed = rows.removeLast();
        rows.add(new Row(printed.groupCode(), printed.change(), view(OrderRowType.CANCELLATION, side(from),
                printed.view().to(), null, null)));
    }

    /** A block of a later correction over {@code taken}; its lessons in pair order. */
    private List<Lesson> block(int from, int to, int subgroup, Lesson... taken) {
        List.of(taken).forEach(Lesson::cancel);
        Change change = new Change(ChangeKind.BLOCK, DAY, from, to, GROUP, subgroup, "admin");
        String label = from == to ? Integer.toString(from) : from + "-" + to;
        rows.add(new Row("4КІ2", change, new ChangeView(label, OrderRowType.BLOCK, side("СТП Кренцін"), null,
                new Side(null, null), "110", subgroup == 0 ? null : subgroup + " підгрупа", 60, null)));
        List<Lesson> lessons = IntStream.rangeClosed(from, to).mapToObj(pair -> {
            Lesson lesson = new Lesson(UUID.randomUUID(), DAY, pair, GROUP, subgroup, UUID.randomUUID(),
                    LessonOrigin.BLOCK);
            lesson.setChangeId(change.getId());
            return lesson;
        }).toList();
        created.addAll(lessons);
        return lessons;
    }

    private Lesson additional(String to) {
        return additional(to, 0);
    }

    private Lesson additional(String to, int subgroup) {
        Change change = change(ChangeKind.ADDITIONAL, subgroup);
        change.setReplacement(id(to, 0), id(to, 1), id(to, 2));
        return add(change, view(OrderRowType.ADDITIONAL, new Side("ДОДАТКОВО", null), side(to), to.split(" ")[2],
                subgroup == 0 ? null : subgroup + " підгрупа"));
    }

    private Lesson additionalOfBothSubgroups(String to) {
        Change change = change(ChangeKind.ADDITIONAL, 1);
        change.setReplacement(id(to, 0), id(to, 1), id(to, 2));
        Lesson second = lesson(2, id(to, 0));
        second.setChangeId(UUID.randomUUID());
        withoutRow.add(second);
        return add(change, view(OrderRowType.ADDITIONAL, new Side("ДОДАТКОВО", null), side(to), to.split(" ")[2], null));
    }

    private Lesson merged(String from, String to) {
        return merged(lesson(1), from, to);
    }

    private Lesson merged(Lesson ofFirstSubgroup, String from, String to) {
        return merged(lesson(2), ofFirstSubgroup, from, to);
    }

    /** Subgroup 2 of the absent teacher joins the lesson of subgroup 1: one lesson of the whole group. */
    private Lesson merged(Lesson ofSecondSubgroup, Lesson ofFirstSubgroup, String from, String to) {
        Stream.concat(withoutRow.stream(), Stream.of(ofFirstSubgroup, ofSecondSubgroup)).forEach(Lesson::cancel);
        Change change = change(ChangeKind.MERGE_SUBGROUPS, 2);
        change.setOriginal(ofSecondSubgroup.getId(), id(from, 0), id(from, 1), id(from, 2));
        change.setSwapLessonId(ofFirstSubgroup.getId());
        change.setReplacement(id(to, 0), id(to, 1), id(to, 2));
        rows.add(new Row("4КІ2", change, view(OrderRowType.MERGE_SUBGROUPS, side(from), side(to), to.split(" ")[2], null)));
        Lesson lesson = lesson(0, id(to, 0));
        lesson.setChangeId(change.getId());
        created.add(lesson);
        return lesson;
    }

    private Lesson add(Change change, ChangeView view) {
        rows.add(new Row("4КІ2", change, view));
        Lesson lesson = lesson(change.getSubgroupNumber(), change.getNewDisciplineId() != null
                ? change.getNewDisciplineId() : change.getOrigDisciplineId());
        lesson.setChangeId(change.getId());
        created.add(lesson);
        return lesson;
    }

    private Change change(ChangeKind kind, int subgroup) {
        return change(kind, subgroup, 2);
    }

    private Change change(ChangeKind kind, int subgroup, int pair) {
        Change change = new Change(kind, DAY, pair, pair, GROUP, subgroup, "admin");
        ReflectionTestUtils.setField(change, "createdAt", Instant.ofEpochSecond(rows.size()));
        return change;
    }

    private static ChangeView view(OrderRowType type, Side from, Side to, String room, String note) {
        return view(2, type, from, to, room, note);
    }

    private static ChangeView view(int pair, OrderRowType type, Side from, Side to, String room, String note) {
        return new ChangeView(Integer.toString(pair), type, from, null, to, room, note, 60, null);
    }

    private static Side side(String text) {
        return new Side(text.split(" ")[0], text.split(" ")[1]);
    }

    private static UUID id(String text, int part) {
        return UUID.nameUUIDFromBytes(text.split(" ")[part].getBytes());
    }
}
