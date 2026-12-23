package ua.vtc.rozklad.core.timetable.internal.schedule;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.tuple;

import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalTime;
import java.util.List;
import java.util.UUID;
import java.util.stream.IntStream;
import org.junit.jupiter.api.Test;
import ua.vtc.rozklad.contracts.Parity;
import ua.vtc.rozklad.contracts.RoomType;
import ua.vtc.rozklad.core.calendar.BellProfile;
import ua.vtc.rozklad.core.calendar.BellTimes;
import ua.vtc.rozklad.core.catalog.DisciplineRef;
import ua.vtc.rozklad.core.catalog.GroupRef;
import ua.vtc.rozklad.core.catalog.RoomRef;
import ua.vtc.rozklad.core.catalog.TeacherRef;
import ua.vtc.rozklad.core.timetable.LessonOrigin;
import ua.vtc.rozklad.core.timetable.LessonStatus;
import ua.vtc.rozklad.core.timetable.LessonView;
import ua.vtc.rozklad.core.timetable.LessonViewKind;

/** LessonView kinds of CONTRACTS.md §1 with the original taken from the change row (order №35 examples). */
class LessonViewAssemblerTest {

    private static final LocalDate MONDAY = LocalDate.of(2026, 10, 19);
    private static final GroupRef GROUP = new GroupRef(UUID.randomUUID(), "4КІ1", 4);
    private static final DisciplineRef STP = new DisciplineRef(UUID.randomUUID(), "СТП",
            "Сучасні технології проєктування", null);
    private static final DisciplineRef NDKS = new DisciplineRef(UUID.randomUUID(), "НДЕКСМ",
            "Надійність, діагностика та експлуатація компʼютерних систем і мереж", "#3366AA");
    private static final TeacherRef KRENTSIN = new TeacherRef(UUID.randomUUID(), "Кренцін М.Д.", "Кренцін");
    private static final TeacherRef NEPYIVODA = new TeacherRef(UUID.randomUUID(), "Непийвода М.В.", "Непийвода");
    private static final RoomRef ROOM_6 = new RoomRef(UUID.randomUUID(), "6", RoomType.COMPUTER_LAB);
    private static final RoomRef ROOM_301 = new RoomRef(UUID.randomUUID(), "301", RoomType.COMPUTER_LAB);

    private final BellTimes bells = bells();

    @Test
    void lessonOfTheBaseTimetableIsRegularWithBellTimes() {
        LessonView view = LessonViewAssembler.view(row(2, LessonStatus.SCHEDULED, LessonOrigin.TEMPLATE, STP,
                KRENTSIN, ROOM_301, null), bells);

        assertThat(view.kind()).isEqualTo(LessonViewKind.REGULAR);
        assertThat(view.startsAt()).isEqualTo(LocalTime.of(9, 40));
        assertThat(view.endsAt()).isEqualTo(LocalTime.of(10, 40));
        assertThat(view.original()).isNull();
        assertThat(view.reasonText()).isNull();
        assertThat(view.changeId()).isNull();
    }

    @Test
    void lessonOfTheBaseTimetableCarriesTheParityOfItsTemplateRow() {
        LessonRow weekly = row(2, LessonStatus.SCHEDULED, LessonOrigin.TEMPLATE, STP, KRENTSIN, ROOM_301, null);

        assertThat(LessonViewAssembler.view(weekly, bells).parity()).isEqualTo(Parity.BOTH);
        assertThat(LessonViewAssembler.view(withTemplateParity(weekly, Parity.NUMERATOR), bells).parity())
                .isEqualTo(Parity.NUMERATOR);
        assertThat(LessonViewAssembler.view(withTemplateParity(weekly, Parity.DENOMINATOR), bells).parity())
                .isEqualTo(Parity.DENOMINATOR);
    }

    @Test
    void cancelledTemplateLessonKeepsItsParity() {
        LessonRow.Change cancel = change("CANCEL", "ABSENT", null, 2, 2, null, null, null, 2);
        LessonRow cancelled = withTemplateParity(row(2, LessonStatus.CANCELLED, LessonOrigin.TEMPLATE, STP,
                KRENTSIN, ROOM_301, cancel), Parity.DENOMINATOR);

        assertThat(LessonViewAssembler.view(cancelled, bells).parity()).isEqualTo(Parity.DENOMINATOR);
    }

    @Test
    void lessonsCreatedByAChangeAdditionalPairOrBlockHaveNoParity() {
        LessonRow.Change substitution = change("REPLACE_TEACHER", "ABSENT", null, 2, 2, null, KRENTSIN, null, 2);
        LessonRow.Change additional = change("ADDITIONAL", null, null, 3, 3, null, null, null, null);
        LessonRow.Change block = change("BLOCK", null, null, 1, 2, null, null, null, null);
        for (LessonRow row : List.of(
                row(2, LessonStatus.SCHEDULED, LessonOrigin.CHANGE, STP, NEPYIVODA, ROOM_301, substitution),
                row(3, LessonStatus.SCHEDULED, LessonOrigin.ADDITIONAL, STP, KRENTSIN, ROOM_6, additional),
                row(1, LessonStatus.SCHEDULED, LessonOrigin.BLOCK, NDKS, NEPYIVODA, ROOM_6, block))) {
            // навіть якщо рядок шаблону відомий, одноразова пара не має парності
            assertThat(LessonViewAssembler.view(withTemplateParity(row, Parity.NUMERATOR), bells).parity())
                    .as(row.origin().name()).isNull();
        }
    }

    @Test
    void mutualSubstitutionShowsTheOriginalFromTheChange() {
        // №35: 4КІ1 | 2 | СТП Кренцін | Зв.зам. | НДКС Непийвода | 6
        LessonRow.Change change = change("REPLACE_DISCIPLINE", "MUTUAL", null, 2, 2, STP, KRENTSIN, ROOM_301, 2);
        LessonView view = LessonViewAssembler.view(row(2, LessonStatus.SCHEDULED, LessonOrigin.CHANGE, NDKS,
                NEPYIVODA, ROOM_6, change), bells);

        assertThat(view.kind()).isEqualTo(LessonViewKind.SUBSTITUTED);
        assertThat(view.reasonText()).isEqualTo("Зв.зам.");
        assertThat(view.original()).isEqualTo(new LessonView.Original(STP, KRENTSIN, ROOM_301, null));
        assertThat(view.changeId()).isEqualTo(change.id());
    }

    /** 1КІ2 | Ін.мова Крисак (п.) | «Об'єднання підгруп»: the students read that the pair is for both of them. */
    @Test
    void mergedSubgroupsAreMarkedAlsoAfterACorrectionOfTheRoom() {
        LessonRow.Change merge = change("MERGE_SUBGROUPS", "ABSENT", null, 2, 2, STP, KRENTSIN, ROOM_301, 2);
        LessonRow merged = row(2, LessonStatus.SCHEDULED, LessonOrigin.CHANGE, STP, NEPYIVODA, ROOM_6, merge);
        LessonRow moved = decidedBy(corrected("ROOM_CHANGE", STP, NEPYIVODA, ROOM_6, LessonOrigin.TEMPLATE), merge);

        for (LessonRow row : List.of(merged, moved)) {
            assertThat(view(row).kind()).isEqualTo(LessonViewKind.SUBSTITUTED);
            assertThat(view(row).mergedSubgroups()).isTrue();
        }
        // another teacher took the merged pair: it is still for both subgroups, unless the discipline is another one
        LessonRow.Start merging = new LessonRow.Start(LessonOrigin.TEMPLATE, 2, STP, KRENTSIN, ROOM_301, null, true);
        assertThat(view(corrected("REPLACE_TEACHER", STP, NEPYIVODA, ROOM_6, LessonOrigin.TEMPLATE).withStart(merging))
                .mergedSubgroups()).isTrue();
        assertThat(view(corrected("REPLACE_DISCIPLINE", NDKS, NEPYIVODA, ROOM_6, LessonOrigin.TEMPLATE)
                .withStart(merging)).mergedSubgroups()).isNull();
        // the absent teacher's own lesson of one subgroup does not take place: it is not the merged one
        assertThat(view(row(2, LessonStatus.CANCELLED, LessonOrigin.TEMPLATE, STP, KRENTSIN, ROOM_301, merge))
                .mergedSubgroups()).isNull();
        for (String kind : List.of("REPLACE_TEACHER", "REPLACE_DISCIPLINE", "ROOM_CHANGE")) {
            assertThat(view(row(2, LessonStatus.SCHEDULED, LessonOrigin.CHANGE, STP, NEPYIVODA, ROOM_6,
                    change(kind, "ABSENT", null, 2, 2, STP, KRENTSIN, ROOM_301, 2))).mergedSubgroups())
                    .as(kind).isNull();
        }
        assertThat(view(row(2, LessonStatus.SCHEDULED, LessonOrigin.TEMPLATE, STP, KRENTSIN, ROOM_301, null))
                .mergedSubgroups()).isNull();
    }

    @Test
    void replacedOriginalIsHiddenWhenItsReplacementIsInTheSameView() {
        LessonRow.Change change = change("REPLACE_TEACHER", "ABSENT", null, 2, 2, STP, KRENTSIN, ROOM_6, 2);
        LessonRow cancelled = row(2, LessonStatus.CANCELLED, LessonOrigin.TEMPLATE, STP, KRENTSIN, ROOM_6, change);
        LessonRow replacement = row(2, LessonStatus.SCHEDULED, LessonOrigin.CHANGE, STP, NEPYIVODA, ROOM_6, change);

        List<LessonView> group = LessonViewAssembler.assemble(List.of(cancelled, replacement), bells, true);
        List<LessonView> absentTeacher = LessonViewAssembler.assemble(List.of(cancelled), bells, true);

        assertThat(group).singleElement().satisfies(view -> {
            assertThat(view.kind()).isEqualTo(LessonViewKind.SUBSTITUTED);
            assertThat(view.reasonText()).isEqualTo("Відп.");
            assertThat(view.original().teacher()).isEqualTo(KRENTSIN);
        });
        assertThat(absentTeacher).singleElement().satisfies(view -> {
            assertThat(view.kind()).isEqualTo(LessonViewKind.CANCELLED);
            assertThat(view.original()).isNull();
        });
    }

    /**
     * №43 replaced Кренцін by Непийвода, amendment №49 cancelled Непийвода's pair: the group sees the
     * pair once, cancelled with the amendment's reason (was: two CANCELLED rows for one pair).
     */
    @Test
    void substitutionCancelledByAnAmendmentIsOneCancelledPair() {
        LessonRow.Change replacement = change("REPLACE_TEACHER", "ABSENT", null, 3, 3, STP, KRENTSIN, ROOM_6, 3);
        LessonRow.Change cancellation = change("CANCEL", "OTHER", "Скасування заміни", 3, 3, STP, NEPYIVODA, ROOM_6, 3);
        LessonRow original = row(3, LessonStatus.CANCELLED, LessonOrigin.TEMPLATE, STP, KRENTSIN, ROOM_6, replacement);
        LessonRow substitute = row(3, LessonStatus.CANCELLED, LessonOrigin.CHANGE, STP, NEPYIVODA, ROOM_6,
                cancellation, replacement.id());

        List<LessonView> group = LessonViewAssembler.assemble(List.of(original, substitute), bells, true);

        assertThat(group).singleElement().satisfies(view -> {
            assertThat(view.id()).isEqualTo(substitute.id());
            assertThat(view.kind()).isEqualTo(LessonViewKind.CANCELLED);
            assertThat(view.reasonText()).isEqualTo("Скасування заміни");
            assertThat(view.changeId()).isEqualTo(cancellation.id());
        });
    }

    /** An amendment gave the substitute's pair to a third teacher: only that lesson is shown. */
    @Test
    void substitutionReassignedByAnAmendmentShowsOnlyTheLastSubstitute() {
        LessonRow.Change first = change("REPLACE_TEACHER", "ABSENT", null, 3, 3, STP, KRENTSIN, ROOM_6, 3);
        LessonRow.Change second = change("REPLACE_TEACHER", "MUTUAL", null, 3, 3, STP, NEPYIVODA, ROOM_6, 3);
        LessonRow original = row(3, LessonStatus.CANCELLED, LessonOrigin.TEMPLATE, STP, KRENTSIN, ROOM_6, first);
        LessonRow substitute = row(3, LessonStatus.CANCELLED, LessonOrigin.CHANGE, STP, NEPYIVODA, ROOM_6, second,
                first.id());
        LessonRow last = row(3, LessonStatus.SCHEDULED, LessonOrigin.CHANGE, STP, KRENTSIN, ROOM_6, second);

        assertThat(LessonViewAssembler.assemble(List.of(original, substitute, last), bells, true))
                .singleElement().satisfies(view -> {
                    assertThat(view.id()).isEqualTo(last.id());
                    assertThat(view.kind()).isEqualTo(LessonViewKind.SUBSTITUTED);
                });
    }

    /** The last change alone does not tell what the lesson is for the reader who knows the timetable. */
    @Test
    void correctedLessonIsComparedWithTheTimetable() {
        LessonView another = view(corrected("REPLACE_TEACHER", NDKS, NEPYIVODA, ROOM_6, LessonOrigin.TEMPLATE));
        LessonView moved = view(corrected("ROOM_CHANGE", NDKS, NEPYIVODA, ROOM_6, LessonOrigin.TEMPLATE));
        LessonView otherRoom = view(corrected("REPLACE_DISCIPLINE", STP, KRENTSIN, ROOM_6, LessonOrigin.TEMPLATE));
        LessonView returned = view(corrected("REPLACE_DISCIPLINE", STP, KRENTSIN, ROOM_301, LessonOrigin.TEMPLATE));

        assertThat(List.of(another, moved)).as("whatever the last change was").allSatisfy(view -> {
            assertThat(view.kind()).isEqualTo(LessonViewKind.SUBSTITUTED);
            assertThat(view.original()).isEqualTo(new LessonView.Original(STP, KRENTSIN, ROOM_301, null));
        });
        assertThat(otherRoom.kind()).isEqualTo(LessonViewKind.ROOM_CHANGED);
        assertThat(otherRoom.original().room()).isEqualTo(ROOM_301);
        assertThat(otherRoom.reasonText()).as("orders print no reason for a room").isNull();
        assertThat(returned.kind()).isEqualTo(LessonViewKind.REGULAR);
        assertThat(returned.original()).isNull();
        assertThat(returned.reasonText()).isNull();
        assertThat(returned.changeId()).as("the row of the order still finds its lesson").isNotNull();
    }

    @Test
    void correctedLessonOfASubgroupAddedOrMovedIsNotOfTheTimetable() {
        LessonRow oneSubgroup = inSubgroup(
                corrected("ROOM_CHANGE", STP, KRENTSIN, ROOM_301, LessonOrigin.TEMPLATE), 1);
        LessonRow additional = corrected("REPLACE_TEACHER", STP, KRENTSIN, ROOM_6, LessonOrigin.ADDITIONAL);
        LessonRow block = corrected("REPLACE_TEACHER", STP, KRENTSIN, ROOM_6, LessonOrigin.BLOCK);
        LessonRow additionalOfAnother = corrected("ROOM_CHANGE", STP, NEPYIVODA, ROOM_6, LessonOrigin.ADDITIONAL);
        LessonRow swapped = corrected("SWAP", STP, KRENTSIN, ROOM_301, LessonOrigin.TEMPLATE);

        assertThat(view(oneSubgroup).kind()).isEqualTo(LessonViewKind.SUBSTITUTED);
        assertThat(view(additional).kind()).isEqualTo(LessonViewKind.ADDITIONAL);
        assertThat(view(additional).original()).isNull();
        assertThat(view(block).kind()).isEqualTo(LessonViewKind.BLOCK);
        assertThat(view(additionalOfAnother).kind()).isEqualTo(LessonViewKind.SUBSTITUTED);
        assertThat(view(swapped).kind()).isEqualTo(LessonViewKind.MOVED);
    }

    /** The last change moved the lesson to another room; why it is not the one of the timetable was decided before. */
    @Test
    void anotherRoomKeepsTheReasonAndThePairTheLessonCameFrom() {
        LessonRow roomOnly = corrected("ROOM_CHANGE", NDKS, NEPYIVODA, ROOM_6, LessonOrigin.TEMPLATE);
        LessonRow.Change replacement = change("REPLACE_DISCIPLINE", "ABSENT", null, 2, 2, null, null, null, null);
        LessonRow.Change swap = new LessonRow.Change(UUID.randomUUID(), "SWAP", "ABSENT", null, 2, 2, null, null, null,
                null, 3);

        LessonRow moved = decidedBy(roomOnly, swap);

        assertThat(view(decidedBy(roomOnly, replacement))).satisfies(view -> {
            assertThat(view.kind()).isEqualTo(LessonViewKind.SUBSTITUTED);
            assertThat(view.reasonText()).isEqualTo("Відп.");
            assertThat(view.original()).isEqualTo(new LessonView.Original(STP, KRENTSIN, ROOM_301, null));
            assertThat(view.changeId()).as("the last change").isEqualTo(roomOnly.changeId());
        });
        assertThat(view(moved)).satisfies(view -> {
            assertThat(view.kind()).isEqualTo(LessonViewKind.MOVED);
            assertThat(view.reasonText()).isEqualTo("Відп.");
            assertThat(view.original()).isEqualTo(new LessonView.Original(STP, KRENTSIN, ROOM_301, 3));
        });
        LessonRow vacated = row(3, LessonStatus.CANCELLED, LessonOrigin.TEMPLATE, NDKS, NEPYIVODA, ROOM_6, swap);
        assertThat(kinds(moved, vacated)).as("«з 3-ї пари» already says it").containsExactly(LessonViewKind.MOVED);
    }

    /** «Пари не буде» next to the same lesson that takes place would contradict it: one row, unless a part is left. */
    @Test
    void cancelledPairIsHiddenNextToTheSameOneGivenBack() {
        LessonRow cancelled = row(3, LessonStatus.CANCELLED, LessonOrigin.TEMPLATE, STP, KRENTSIN, ROOM_6,
                change("CANCEL", "OTHER", "Відр.", 3, 3, STP, KRENTSIN, ROOM_6, 3));
        LessonRow back = row(3, LessonStatus.SCHEDULED, LessonOrigin.ADDITIONAL, STP, KRENTSIN, ROOM_6,
                change("ADDITIONAL", "OTHER", null, 3, 3, null, null, null, null));
        LessonRow another = row(3, LessonStatus.SCHEDULED, LessonOrigin.ADDITIONAL, NDKS, NEPYIVODA, ROOM_6,
                change("ADDITIONAL", "OTHER", null, 3, 3, null, null, null, null));

        assertThat(kinds(cancelled, back)).containsExactly(LessonViewKind.ADDITIONAL);
        assertThat(kinds(inSubgroup(cancelled, 1), back)).containsExactly(LessonViewKind.ADDITIONAL);
        assertThat(kinds(cancelled, inSubgroup(back, 1))).as("the second subgroup still has no pair")
                .containsExactly(LessonViewKind.CANCELLED, LessonViewKind.ADDITIONAL);
        LessonRow inSubgroups = laterInSubgroups(cancelled);
        assertThat(kinds(inSubgroups, inSubgroup(back, 1), inSubgroup(back, 2))).as("each subgroup has its pair again")
                .containsExactly(LessonViewKind.ADDITIONAL, LessonViewKind.ADDITIONAL);
        assertThat(kinds(inSubgroups, inSubgroup(back, 1))).as("the day of the teacher of one subgroup")
                .containsExactly(LessonViewKind.ADDITIONAL);
        assertThat(kinds(inSubgroups)).as("the day of a teacher whose pair went to others")
                .containsExactly(LessonViewKind.CANCELLED);
        LessonRow off = withId(1, inSubgroups);
        LessonRow firstOffAgain = withId(2, inSubgroup(cancelled, 1));
        LessonRow secondOffAgain = withId(3, inSubgroup(cancelled, 2));
        assertThat(kinds(off, firstOffAgain, secondOffAgain)).as("both got it back and lost it again: one row each")
                .containsExactly(LessonViewKind.CANCELLED, LessonViewKind.CANCELLED);
        assertThat(kinds(off, firstOffAgain)).as("the same in the day of a teacher")
                .containsExactly(LessonViewKind.CANCELLED);
        assertThat(kinds(withId(4, inSubgroups), firstOffAgain)).as("the pair before the merge is not a later one")
                .hasSize(2);
        assertThat(kinds(cancelled, another)).as("another discipline does not give the pair back")
                .containsExactly(LessonViewKind.CANCELLED, LessonViewKind.ADDITIONAL);
    }

    /**
     * Cancelled, given back as an additional pair, cancelled again; or, in the day of a teacher, taken from him twice:
     * the lessons in between are not in his view. One row, the last decision.
     */
    @Test
    void aPairCancelledTwiceIsOneCancelledPairWithTheLastDecision() {
        LessonRow first = withId(1, row(3, LessonStatus.CANCELLED, LessonOrigin.TEMPLATE, STP, KRENTSIN, ROOM_6,
                change("CANCEL", "ABSENT", null, 3, 3, STP, KRENTSIN, ROOM_6, 3)));
        LessonRow again = withId(2, row(3, LessonStatus.CANCELLED, LessonOrigin.ADDITIONAL, STP, KRENTSIN, ROOM_6,
                change("CANCEL", "MUTUAL", null, 3, 3, STP, KRENTSIN, ROOM_6, 3), UUID.randomUUID()));

        // the order of the rows does not tell which one is newer
        for (List<LessonRow> rows : List.of(List.of(first, again), List.of(again, first))) {
            assertThat(LessonViewAssembler.assemble(rows, bells, true)).singleElement().satisfies(view -> {
                assertThat(view.id()).isEqualTo(again.id());
                assertThat(view.reasonText()).isEqualTo("Зв.зам.");
            });
        }
        LessonRow otherDiscipline = withId(3, row(3, LessonStatus.CANCELLED, LessonOrigin.ADDITIONAL, NDKS, NEPYIVODA,
                ROOM_6, change("CANCEL", "MUTUAL", null, 3, 3, NDKS, NEPYIVODA, ROOM_6, 3), UUID.randomUUID()));
        assertThat(kinds(inSubgroup(first, 1), inSubgroup(again, 2), otherDiscipline))
                .as("another subgroup or discipline is another pair").hasSize(3);
    }

    /** SWAP moved pair 3 to pair 2, a correction took the moved lesson off: pair 3 does not come back by itself. */
    @Test
    void cancelledMoveLeavesTheMovedLessonCancelledInItsOwnPair() {
        LessonRow.Change swap = new LessonRow.Change(UUID.randomUUID(), "SWAP", "ABSENT", null, 2, 2, STP, KRENTSIN,
                ROOM_301, 2, 3);
        LessonRow original = row(2, LessonStatus.CANCELLED, LessonOrigin.TEMPLATE, STP, KRENTSIN, ROOM_301, swap);
        LessonRow vacated = row(3, LessonStatus.CANCELLED, LessonOrigin.TEMPLATE, NDKS, NEPYIVODA, ROOM_6, swap);
        LessonRow moved = row(2, LessonStatus.CANCELLED, LessonOrigin.CHANGE, NDKS, NEPYIVODA, ROOM_6,
                change("CANCEL", "OTHER", null, 2, 2, NDKS, NEPYIVODA, ROOM_6, 2), swap.id());

        assertThat(LessonViewAssembler.assemble(List.of(original, moved, vacated), bells, true))
                .extracting(LessonView::id).containsExactly(moved.id(), vacated.id());
    }

    private LessonView view(LessonRow row) {
        return LessonViewAssembler.view(row, bells);
    }

    private List<LessonViewKind> kinds(LessonRow... rows) {
        return LessonViewAssembler.assemble(List.of(rows), bells, true).stream().map(LessonView::kind).toList();
    }

    @Test
    void cancelledPairKeepsItsReason() {
        LessonRow.Change change = change("CANCEL", "OTHER", "Хвороба групи", 1, 1, STP, KRENTSIN, null, 1);

        LessonView view = LessonViewAssembler.view(row(1, LessonStatus.CANCELLED, LessonOrigin.TEMPLATE, STP,
                KRENTSIN, null, change), bells);

        assertThat(view.kind()).isEqualTo(LessonViewKind.CANCELLED);
        assertThat(view.reasonText()).isEqualTo("Хвороба групи");
    }

    @Test
    void swapIsShownAsMovedFromTheOriginalPair() {
        LessonRow.Change change = change("SWAP", "ABSENT", null, 2, 4, null, null, null, 4);

        LessonView view = LessonViewAssembler.view(row(2, LessonStatus.SCHEDULED, LessonOrigin.CHANGE, NDKS,
                NEPYIVODA, ROOM_6, change), bells);

        assertThat(view.kind()).isEqualTo(LessonViewKind.MOVED);
        assertThat(view.original()).isEqualTo(new LessonView.Original(null, null, null, 4));
    }

    @Test
    void swapNamesThePairTheMovedLessonCameFrom() {
        // SWAP зберігає пару вихідного заняття (2) і заняття, яке переставили (3), окремо
        LessonRow.Change swap = new LessonRow.Change(UUID.randomUUID(), "SWAP", "ABSENT", null, 2, 2, STP, KRENTSIN,
                ROOM_301, 2, 3);
        LessonRow moved = row(2, LessonStatus.SCHEDULED, LessonOrigin.CHANGE, NDKS, NEPYIVODA, ROOM_6, swap);
        LessonRow original = row(2, LessonStatus.CANCELLED, LessonOrigin.TEMPLATE, STP, KRENTSIN, ROOM_301, swap);
        LessonRow vacated = row(3, LessonStatus.CANCELLED, LessonOrigin.TEMPLATE, NDKS, NEPYIVODA, ROOM_6, swap);

        List<LessonView> group = LessonViewAssembler.assemble(List.of(original, moved, vacated), bells, true);

        assertThat(group).singleElement().satisfies(view -> {
            assertThat(view.kind()).isEqualTo(LessonViewKind.MOVED);
            assertThat(view.original()).isEqualTo(new LessonView.Original(STP, KRENTSIN, ROOM_301, 3));
        });
        assertThat(LessonViewAssembler.view(vacated, bells)).satisfies(view -> {
            assertThat(view.kind()).isEqualTo(LessonViewKind.CANCELLED);
            assertThat(view.reasonText()).isEqualTo("Відп.");
            assertThat(view.changeId()).isEqualTo(swap.id());
        });
    }

    @Test
    void roomChangeAdditionalPairAndBlock() {
        LessonView roomChanged = LessonViewAssembler.view(row(4, LessonStatus.SCHEDULED, LessonOrigin.TEMPLATE, STP,
                KRENTSIN, ROOM_6, change("ROOM_CHANGE", null, null, 4, 4, null, null, ROOM_301, null)), bells);
        LessonView additional = LessonViewAssembler.view(row(3, LessonStatus.SCHEDULED, LessonOrigin.ADDITIONAL, STP,
                KRENTSIN, ROOM_6, change("ADDITIONAL", "OTHER", "Відпрацювання", 3, 3, null, null, null, null)),
                bells);
        LessonView block = LessonViewAssembler.view(row(1, LessonStatus.SCHEDULED, LessonOrigin.BLOCK, STP,
                KRENTSIN, ROOM_6, change("BLOCK", null, null, 1, 4, null, null, null, null)), bells);

        assertThat(roomChanged.kind()).isEqualTo(LessonViewKind.ROOM_CHANGED);
        assertThat(roomChanged.original()).isEqualTo(new LessonView.Original(null, null, ROOM_301, null));
        assertThat(additional.kind()).isEqualTo(LessonViewKind.ADDITIONAL);
        // як у розпорядженні: додаткова пара друкується без причини
        assertThat(additional.reasonText()).isNull();
        assertThat(additional.original()).isNull();
        assertThat(block.kind()).isEqualTo(LessonViewKind.BLOCK);
        assertThat(block.startsAt()).isEqualTo(LocalTime.of(8, 30));
        assertThat(block.endsAt()).as("the row is pair 1 of the block").isEqualTo(LocalTime.of(9, 30));
    }

    /** A block of pairs 1-4 is four lessons: each takes its own pair, so calendars and grids do not overlap. */
    @Test
    void everyPairOfABlockEndsWithItsOwnBell() {
        LessonRow.Change block = change("BLOCK", null, null, 1, 4, null, null, null, null);
        List<LessonRow> rows = IntStream.rangeClosed(1, 4).mapToObj(pair -> row(pair, LessonStatus.SCHEDULED,
                LessonOrigin.BLOCK, STP, KRENTSIN, ROOM_6, block)).toList();

        assertThat(LessonViewAssembler.assemble(rows, bells, true))
                .extracting(LessonView::pair, LessonView::startsAt, LessonView::endsAt).containsExactly(
                        tuple(1, LocalTime.of(8, 30), LocalTime.of(9, 30)),
                        tuple(2, LocalTime.of(9, 40), LocalTime.of(10, 40)),
                        tuple(3, LocalTime.of(11, 0), LocalTime.of(12, 0)),
                        tuple(4, LocalTime.of(12, 10), LocalTime.of(13, 10)));
    }

    @Test
    void withoutBellProfileTheLessonHasNoTimes() {
        LessonView view = LessonViewAssembler.view(row(1, LessonStatus.SCHEDULED, LessonOrigin.TEMPLATE, STP, null,
                null, null), BellTimes.none());

        assertThat(view.startsAt()).isNull();
        assertThat(view.endsAt()).isNull();
        assertThat(view.teacher()).isNull();
    }

    /** A lesson the change created (origin other than TEMPLATE) or one it cancelled (TEMPLATE). */
    private static LessonRow row(int pair, LessonStatus status, LessonOrigin origin, DisciplineRef discipline,
                                 TeacherRef teacher, RoomRef room, LessonRow.Change change) {
        UUID createdBy = origin == LessonOrigin.TEMPLATE || change == null ? null : change.id();
        return row(pair, status, origin, discipline, teacher, room, change, createdBy);
    }

    private static LessonRow row(int pair, LessonStatus status, LessonOrigin origin, DisciplineRef discipline,
                                 TeacherRef teacher, RoomRef room, LessonRow.Change change, UUID createdBy) {
        return new LessonRow(UUID.randomUUID(), MONDAY, pair, 0, status, origin, false,
                Instant.parse("2026-10-16T12:00:00Z"), GROUP, discipline, teacher, room, change, createdBy,
                origin == LessonOrigin.TEMPLATE ? Parity.BOTH : null, false, null);
    }

    /** Pair 2 after a correction; the chain of changes began with «СТП Кренцін, 301» of {@code origin}. */
    private static LessonRow corrected(String kind, DisciplineRef discipline, TeacherRef teacher, RoomRef room,
                                       LessonOrigin origin) {
        // the correction itself replaced the previous version: «НДЕКСМ Непийвода, 6»
        return row(2, LessonStatus.SCHEDULED, LessonOrigin.CHANGE, discipline, teacher, room,
                change(kind, "MUTUAL", null, 2, 2, NDKS, NEPYIVODA, ROOM_6, 2))
                .withStart(new LessonRow.Start(origin, 0, STP, KRENTSIN, ROOM_301, null, false));
    }

    /** Ids of lessons are time-ordered. */
    private static LessonRow withId(long order, LessonRow row) {
        return new LessonRow(new UUID(order, 0), row.date(), row.pair(), row.subgroup(), row.status(), row.origin(),
                row.online(), row.updatedAt(), row.group(), row.discipline(), row.teacher(), row.room(), row.change(),
                row.createdBy(), row.templateParity(), row.laterInSubgroups(), row.start());
    }

    private static LessonRow decidedBy(LessonRow row, LessonRow.Change decision) {
        LessonRow.Start start = row.start();
        return row.withStart(new LessonRow.Start(start.origin(), start.subgroup(), start.discipline(), start.teacher(),
                start.room(), decision, start.merged()));
    }

    private static LessonRow inSubgroup(LessonRow row, int subgroup) {
        return new LessonRow(row.id(), row.date(), row.pair(), subgroup, row.status(), row.origin(), row.online(),
                row.updatedAt(), row.group(), row.discipline(), row.teacher(), row.room(), row.change(),
                row.createdBy(), row.templateParity(), row.laterInSubgroups(), row.start());
    }

    /** What the query answers when the other lessons of the group in the pair are those of both subgroups. */
    private static LessonRow laterInSubgroups(LessonRow row) {
        return new LessonRow(row.id(), row.date(), row.pair(), row.subgroup(), row.status(), row.origin(),
                row.online(), row.updatedAt(), row.group(), row.discipline(), row.teacher(), row.room(), row.change(),
                row.createdBy(), row.templateParity(), true, row.start());
    }

    private static LessonRow withTemplateParity(LessonRow row, Parity parity) {
        return new LessonRow(row.id(), row.date(), row.pair(), row.subgroup(), row.status(), row.origin(),
                row.online(), row.updatedAt(), row.group(), row.discipline(), row.teacher(), row.room(), row.change(),
                row.createdBy(), parity, row.laterInSubgroups(), row.start());
    }

    private static LessonRow.Change change(String kind, String reasonCode, String reasonText, int pairFrom,
                                           int pairTo, DisciplineRef discipline, TeacherRef teacher, RoomRef room,
                                           Integer originalPair) {
        return new LessonRow.Change(UUID.randomUUID(), kind, reasonCode, reasonText, pairFrom, pairTo, discipline,
                teacher, room, originalPair, null);
    }

    private static BellTimes bells() {
        BellProfile profile = new BellProfile("2 зміни, 60 хв");
        profile.addSlot(1, 1, LocalTime.of(8, 30), LocalTime.of(9, 30));
        profile.addSlot(1, 2, LocalTime.of(9, 40), LocalTime.of(10, 40));
        profile.addSlot(1, 3, LocalTime.of(11, 0), LocalTime.of(12, 0));
        profile.addSlot(1, 4, LocalTime.of(12, 10), LocalTime.of(13, 10));
        return BellTimes.of(profile);
    }
}
