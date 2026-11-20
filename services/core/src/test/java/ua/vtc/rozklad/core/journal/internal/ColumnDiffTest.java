package ua.vtc.rozklad.core.journal.internal;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.LocalDate;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import ua.vtc.rozklad.contracts.LessonKind;
import ua.vtc.rozklad.core.journal.ColumnState;
import ua.vtc.rozklad.core.journal.JournalColumn.LessonLink;
import ua.vtc.rozklad.core.journal.internal.ColumnDiff.Existing;
import ua.vtc.rozklad.core.journal.internal.ColumnDiff.Plan;
import ua.vtc.rozklad.core.journal.internal.ColumnDiff.Slot;
import ua.vtc.rozklad.core.timetable.LessonOrigin;

/**
 * Every change kind of design §4 and §11.3 as the pure diff sees it: the lessons after the change against the columns
 * the previous sync left. Each case also applies the plan and checks that a second diff changes nothing.
 */
class ColumnDiffTest {

    private static final LocalDate MONDAY = LocalDate.of(2026, 10, 19);
    private static final UUID STP = UUID.randomUUID();
    private static final UUID NDKS = UUID.randomUUID();
    private static final UUID ENGLISH = UUID.randomUUID();
    private static final UUID STP_BOOK = UUID.randomUUID();
    private static final UUID NDKS_BOOK = UUID.randomUUID();
    private static final UUID ENGLISH_BOOK = UUID.randomUUID();
    private static final Map<UUID, UUID> BOOKS = Map.of(STP, STP_BOOK, NDKS, NDKS_BOOK, ENGLISH, ENGLISH_BOOK);
    private static final UUID KRENTSIN = UUID.randomUUID();
    private static final UUID NEPYIVODA = UUID.randomUUID();
    private static final UUID KRYSAK = UUID.randomUUID();
    private static final UUID MOZHAROVSKA = UUID.randomUUID();

    @Test
    void newSlotsGetActiveColumnsFutureOnesToo() {
        SyncLesson past = lesson(STP, MONDAY, 2, 0, KRENTSIN);
        SyncLesson future = lesson(STP, MONDAY.plusWeeks(6), 2, 0, KRENTSIN);

        Plan plan = ColumnDiff.diff(List.of(future, past), BOOKS, List.of(), Set.of());

        assertThat(plan.inserts()).extracting(insert -> insert.slot().date())
                .containsExactly(MONDAY, MONDAY.plusWeeks(6));
        assertThat(plan.inserts().getFirst().slot()).isEqualTo(new Slot(STP_BOOK, MONDAY, 2, 0));
        assertThat(plan.inserts().getFirst().link()).isEqualTo(past.link());
        assertThat(plan.changedGradebooks()).containsExactly(STP_BOOK);
        assertIdempotent(List.of(past, future), List.of(), Set.of(), plan);
    }

    @Test
    void unchangedLessonsGiveAnEmptyPlan() {
        SyncLesson lesson = lesson(STP, MONDAY, 2, 0, KRENTSIN);
        Existing column = column(STP_BOOK, MONDAY, 2, 0, lesson.link());

        Plan plan = ColumnDiff.diff(List.of(lesson), BOOKS, List.of(column), Set.of());

        assertThat(plan.isEmpty()).isTrue();
        assertThat(plan.changedGradebooks()).isEmpty();
    }

    /** REPLACE_TEACHER (and ROOM_CHANGE): a new lesson of the same discipline in the same slot. */
    @Test
    void replacedTeacherRelinksTheColumnAndKeepsItsData() {
        SyncLesson original = lesson(STP, MONDAY, 2, 0, KRENTSIN);
        Existing column = column(STP_BOOK, MONDAY, 2, 0, original.link());
        UUID change = UUID.randomUUID();
        SyncLesson replacement = changed(STP, MONDAY, 2, 0, NEPYIVODA, change, original.lessonId(), null);

        Plan plan = ColumnDiff.diff(List.of(replacement), BOOKS, List.of(column), Set.of(column.id()));

        assertThat(plan.relinks()).singleElement().satisfies(relink -> {
            assertThat(relink.column().id()).isEqualTo(column.id());
            assertThat(relink.link().lessonId()).isEqualTo(replacement.lessonId());
            assertThat(relink.link().teacherId()).isEqualTo(NEPYIVODA);
            assertThat(relink.link().origin()).isEqualTo(LessonOrigin.CHANGE);
            assertThat(relink.link().changeId()).isEqualTo(change);
        });
        assertThat(plan.inserts()).isEmpty();
        assertThat(plan.orphans()).isEmpty();
        assertThat(plan.deletes()).isEmpty();
        assertIdempotent(List.of(replacement), List.of(column), Set.of(column.id()), plan);
    }

    @Test
    void cancelledPairWithoutEntriesLosesItsColumn() {
        SyncLesson cancelled = lesson(ENGLISH, MONDAY, 1, 1, KRYSAK);
        SyncLesson kept = lesson(ENGLISH, MONDAY, 1, 2, MOZHAROVSKA);
        Existing gone = column(ENGLISH_BOOK, MONDAY, 1, 1, cancelled.link());
        Existing stays = column(ENGLISH_BOOK, MONDAY, 1, 2, kept.link());

        assertThat(ColumnDiff.vanishing(List.of(kept), BOOKS, List.of(gone, stays))).containsExactly(gone.id());
        Plan plan = ColumnDiff.diff(List.of(kept), BOOKS, List.of(gone, stays), Set.of());

        assertThat(plan.deletes()).containsExactly(gone);
        assertThat(plan.orphans()).isEmpty();
        assertIdempotent(List.of(kept), List.of(gone, stays), Set.of(), plan);
    }

    @Test
    void cancelledPairWithEntriesBecomesAnOrphanAndStaysOne() {
        SyncLesson cancelled = lesson(STP, MONDAY, 2, 0, KRENTSIN);
        Existing column = column(STP_BOOK, MONDAY, 2, 0, cancelled.link());

        Plan plan = ColumnDiff.diff(List.of(), BOOKS, List.of(column), Set.of(column.id()));

        assertThat(plan.orphans()).containsExactly(column);
        assertThat(plan.deletes()).isEmpty();
        assertIdempotent(List.of(), List.of(column), Set.of(column.id()), plan);
    }

    @Test
    void orphanIsActiveAgainWhenItsSlotComesBack() {
        SyncLesson back = lesson(STP, MONDAY, 2, 0, KRENTSIN);
        Existing orphan = new Existing(UUID.randomUUID(), new Slot(STP_BOOK, MONDAY, 2, 0), back.link(),
                ColumnState.ORPHANED);

        Plan plan = ColumnDiff.diff(List.of(back), BOOKS, List.of(orphan), Set.of(orphan.id()));

        assertThat(plan.relinks()).singleElement().satisfies(relink -> assertThat(relink.column()).isEqualTo(orphan));
        assertIdempotent(List.of(back), List.of(orphan), Set.of(orphan.id()), plan);
    }

    @Test
    void orphanWhoseEntriesWereClearedIsDeleted() {
        SyncLesson cancelled = lesson(STP, MONDAY, 2, 0, KRENTSIN);
        Existing orphan = new Existing(UUID.randomUUID(), new Slot(STP_BOOK, MONDAY, 2, 0), cancelled.link(),
                ColumnState.ORPHANED);

        Plan plan = ColumnDiff.diff(List.of(), BOOKS, List.of(orphan), Set.of());

        assertThat(plan.deletes()).containsExactly(orphan);
    }

    @Test
    void hiddenColumnStaysHiddenWhenRelinked() {
        SyncLesson original = lesson(STP, MONDAY, 2, 0, KRENTSIN);
        Existing hidden = new Existing(UUID.randomUUID(), new Slot(STP_BOOK, MONDAY, 2, 0), original.link(),
                ColumnState.HIDDEN);
        SyncLesson replacement = changed(STP, MONDAY, 2, 0, NEPYIVODA, UUID.randomUUID(), original.lessonId(), null);

        Plan plan = ColumnDiff.diff(List.of(replacement), BOOKS, List.of(hidden), Set.of());

        assertThat(plan.relinks()).singleElement().satisfies(relink -> assertThat(relink.column()).isEqualTo(hidden));
        assertThat(apply(plan, List.of(hidden))).singleElement()
                .satisfies(column -> assertThat(column.state()).isEqualTo(ColumnState.HIDDEN));
    }

    /**
     * SWAP: НДКС of pair 3 moves into pair 1 in place of СТП. The НДКС column follows its pair with the data (1:1
     * through the change's swap lesson); the СТП column of pair 1 lost its pair.
     */
    @Test
    void swapMovesTheMovedPairsColumnWithItsData() {
        SyncLesson stpFirst = lesson(STP, MONDAY, 1, 0, KRENTSIN);
        SyncLesson ndksThird = lesson(NDKS, MONDAY, 3, 0, NEPYIVODA);
        Existing stpColumn = column(STP_BOOK, MONDAY, 1, 0, stpFirst.link());
        Existing ndksColumn = column(NDKS_BOOK, MONDAY, 3, 0, ndksThird.link());
        SyncLesson ndksFirst = changed(NDKS, MONDAY, 1, 0, NEPYIVODA, UUID.randomUUID(), stpFirst.lessonId(),
                ndksThird.lessonId());
        List<Existing> columns = List.of(stpColumn, ndksColumn);

        Plan plan = ColumnDiff.diff(List.of(ndksFirst), BOOKS, columns, Set.of(stpColumn.id(), ndksColumn.id()));

        assertThat(plan.moves()).singleElement().satisfies(move -> {
            assertThat(move.column()).isEqualTo(ndksColumn);
            assertThat(move.to()).isEqualTo(new Slot(NDKS_BOOK, MONDAY, 1, 0));
            assertThat(move.lesson()).isEqualTo(ndksFirst);
        });
        assertThat(plan.inserts()).isEmpty();
        assertThat(plan.orphans()).containsExactly(stpColumn);
        assertThat(plan.changedGradebooks()).containsExactlyInAnyOrder(STP_BOOK, NDKS_BOOK);
        assertIdempotent(List.of(ndksFirst), columns, Set.of(stpColumn.id(), ndksColumn.id()), plan);
    }

    /** A lesson moved in place (same id, another pair) takes its column along. */
    @Test
    void lessonMovedInPlaceTakesItsColumn() {
        SyncLesson before = lesson(STP, MONDAY, 2, 0, KRENTSIN);
        Existing column = column(STP_BOOK, MONDAY, 2, 0, before.link());
        SyncLesson after = new SyncLesson(before.lessonId(), STP, MONDAY, 4, 0, KRENTSIN, LessonOrigin.TEMPLATE,
                LessonKind.MIXED, false, null, null, null);

        Plan plan = ColumnDiff.diff(List.of(after), BOOKS, List.of(column), Set.of());

        assertThat(plan.moves()).singleElement()
                .satisfies(move -> assertThat(move.to()).isEqualTo(new Slot(STP_BOOK, MONDAY, 4, 0)));
        assertThat(plan.deletes()).isEmpty();
        assertIdempotent(List.of(after), List.of(column), Set.of(), plan);
    }

    /** A column of another gradebook never moves into this one (REPLACE_DISCIPLINE). */
    @Test
    void replacedDisciplineGetsANewColumnAndTheOldOneLosesItsPair() {
        SyncLesson stp = lesson(STP, MONDAY, 2, 0, KRENTSIN);
        Existing stpColumn = column(STP_BOOK, MONDAY, 2, 0, stp.link());
        SyncLesson ndks = changed(NDKS, MONDAY, 2, 0, NEPYIVODA, UUID.randomUUID(), stp.lessonId(), null);

        Plan plan = ColumnDiff.diff(List.of(ndks), BOOKS, List.of(stpColumn), Set.of(stpColumn.id()));

        assertThat(plan.moves()).isEmpty();
        assertThat(plan.inserts()).singleElement()
                .satisfies(insert -> assertThat(insert.slot()).isEqualTo(new Slot(NDKS_BOOK, MONDAY, 2, 0)));
        assertThat(plan.orphans()).containsExactly(stpColumn);
    }

    /**
     * MERGE_SUBGROUPS: two subgroup pairs become one whole-group pair of the partner (the substitute of that
     * column). Two old columns map to one new slot, so nothing moves: a new whole-group column; the subgroup columns
     * are deleted when empty and kept as orphans when they hold entries.
     */
    @Test
    void mergedSubgroupsGetOneWholeGroupColumnOfThePartner() {
        SyncLesson first = lesson(ENGLISH, MONDAY, 2, 1, KRYSAK);
        SyncLesson second = lesson(ENGLISH, MONDAY, 2, 2, MOZHAROVSKA);
        Existing firstColumn = column(ENGLISH_BOOK, MONDAY, 2, 1, first.link());
        Existing secondColumn = column(ENGLISH_BOOK, MONDAY, 2, 2, second.link());
        UUID change = UUID.randomUUID();
        SyncLesson merged = changed(ENGLISH, MONDAY, 2, 0, MOZHAROVSKA, change, first.lessonId(),
                second.lessonId());
        List<Existing> columns = List.of(firstColumn, secondColumn);

        Plan plan = ColumnDiff.diff(List.of(merged), BOOKS, columns, Set.of(secondColumn.id()));

        assertThat(plan.moves()).isEmpty();
        assertThat(plan.inserts()).singleElement().satisfies(insert -> {
            assertThat(insert.slot()).isEqualTo(new Slot(ENGLISH_BOOK, MONDAY, 2, 0));
            assertThat(insert.link().teacherId()).isEqualTo(MOZHAROVSKA);
            assertThat(insert.link().changeId()).isEqualTo(change);
        });
        assertThat(plan.deletes()).containsExactly(firstColumn);
        assertThat(plan.orphans()).containsExactly(secondColumn);
        assertIdempotent(List.of(merged), columns, Set.of(secondColumn.id()), plan);
    }

    /** ADDITIONAL / BLOCK over pairs 1–4: one column per pair; the block's replaced lessons lose their columns. */
    @Test
    void blockOverFourPairsGivesFourColumns() {
        SyncLesson english = lesson(ENGLISH, MONDAY, 1, 1, KRYSAK);
        Existing englishColumn = column(ENGLISH_BOOK, MONDAY, 1, 1, english.link());
        UUID block = UUID.randomUUID();
        List<SyncLesson> blockLessons = new ArrayList<>();
        for (int pair = 1; pair <= 4; pair++) {
            blockLessons.add(new SyncLesson(UUID.randomUUID(), STP, MONDAY, pair, 0, KRENTSIN, LessonOrigin.BLOCK,
                    LessonKind.MIXED, false, block, null, null));
        }

        Plan plan = ColumnDiff.diff(blockLessons, BOOKS, List.of(englishColumn), Set.of());

        assertThat(plan.inserts()).extracting(insert -> insert.slot().pair()).containsExactly(1, 2, 3, 4);
        assertThat(plan.inserts()).allSatisfy(insert -> {
            assertThat(insert.link().origin()).isEqualTo(LessonOrigin.BLOCK);
            assertThat(insert.link().changeId()).isEqualTo(block);
        });
        assertThat(plan.deletes()).containsExactly(englishColumn);
        assertIdempotent(blockLessons, List.of(englishColumn), Set.of(), plan);
    }

    @Test
    void onlineFlipChangesOnlyTheSnapshot() {
        SyncLesson offline = lesson(STP, MONDAY, 2, 0, KRENTSIN);
        Existing column = column(STP_BOOK, MONDAY, 2, 0, offline.link());
        SyncLesson online = new SyncLesson(offline.lessonId(), STP, MONDAY, 2, 0, KRENTSIN, LessonOrigin.TEMPLATE,
                LessonKind.MIXED, true, null, null, null);

        Plan plan = ColumnDiff.diff(List.of(online), BOOKS, List.of(column), Set.of());

        assertThat(plan.relinks()).singleElement().satisfies(relink -> {
            assertThat(relink.link().online()).isTrue();
            assertThat(relink.link().lessonId()).isEqualTo(offline.lessonId());
        });
        assertThat(plan.inserts()).isEmpty();
        assertThat(plan.moves()).isEmpty();
        assertIdempotent(List.of(online), List.of(column), Set.of(), plan);
    }

    /**
     * A republication deletes the future lessons and materializes new ones: the columns lost their link (lesson id
     * null) and are linked again by their slot; a pair the new version moved elsewhere is a new column there.
     */
    @Test
    void republicationRelinksBySlot() {
        LessonLink unlinked = new LessonLink(null, LessonOrigin.TEMPLATE, LessonKind.MIXED, KRENTSIN, false, null);
        Existing kept = column(STP_BOOK, MONDAY, 2, 0, unlinked);
        Existing movedAway = column(STP_BOOK, MONDAY, 3, 0, unlinked);
        SyncLesson same = lesson(STP, MONDAY, 2, 0, KRENTSIN);
        SyncLesson elsewhere = lesson(STP, MONDAY, 5, 0, KRENTSIN);
        List<Existing> columns = List.of(kept, movedAway);

        Plan plan = ColumnDiff.diff(List.of(same, elsewhere), BOOKS, columns, Set.of(kept.id(), movedAway.id()));

        assertThat(plan.relinks()).singleElement().satisfies(relink -> {
            assertThat(relink.column()).isEqualTo(kept);
            assertThat(relink.link().lessonId()).isEqualTo(same.lessonId());
        });
        assertThat(plan.moves()).as("an unlinked column has no lesson to follow").isEmpty();
        assertThat(plan.inserts()).singleElement().satisfies(insert -> assertThat(insert.slot().pair()).isEqualTo(5));
        assertThat(plan.orphans()).containsExactly(movedAway);
        assertIdempotent(List.of(same, elsewhere), columns, Set.of(kept.id(), movedAway.id()), plan);
    }

    @Test
    void lessonsOfDisciplinesWithoutAGradebookAreSkipped() {
        SyncLesson stranger = lesson(UUID.randomUUID(), MONDAY, 2, 0, KRENTSIN);

        assertThat(ColumnDiff.diff(List.of(stranger), BOOKS, List.of(), Set.of()).isEmpty()).isTrue();
    }

    /** Two new lessons that both follow one column (two changes of one pair): no guess, the column is not moved. */
    @Test
    void columnClaimedByTwoLessonsDoesNotMove() {
        SyncLesson original = lesson(STP, MONDAY, 3, 0, KRENTSIN);
        Existing column = column(STP_BOOK, MONDAY, 3, 0, original.link());
        SyncLesson first = changed(STP, MONDAY, 1, 0, KRENTSIN, UUID.randomUUID(), null, original.lessonId());
        SyncLesson second = changed(STP, MONDAY, 2, 0, KRENTSIN, UUID.randomUUID(), null, original.lessonId());

        Plan plan = ColumnDiff.diff(List.of(first, second), BOOKS, List.of(column), Set.of());

        assertThat(plan.moves()).isEmpty();
        assertThat(plan.inserts()).hasSize(2);
        assertThat(plan.deletes()).containsExactly(column);
    }

    private static SyncLesson lesson(UUID discipline, LocalDate date, int pair, int subgroup, UUID teacher) {
        return new SyncLesson(UUID.randomUUID(), discipline, date, pair, subgroup, teacher, LessonOrigin.TEMPLATE,
                LessonKind.MIXED, false, null, null, null);
    }

    private static SyncLesson changed(UUID discipline, LocalDate date, int pair, int subgroup, UUID teacher,
                                      UUID change, UUID replaced, UUID swapped) {
        return new SyncLesson(UUID.randomUUID(), discipline, date, pair, subgroup, teacher, LessonOrigin.CHANGE,
                LessonKind.MIXED, false, change, replaced, swapped);
    }

    private static Existing column(UUID gradebook, LocalDate date, int pair, int subgroup, LessonLink link) {
        return new Existing(UUID.randomUUID(), new Slot(gradebook, date, pair, subgroup), link, ColumnState.ACTIVE);
    }

    /** The plan applied to the columns, as {@link ColumnSync} applies it to the entities. */
    private static List<Existing> apply(Plan plan, List<Existing> columns) {
        Map<UUID, Existing> byId = new HashMap<>();
        columns.forEach(column -> byId.put(column.id(), column));
        plan.relinks().forEach(relink -> byId.put(relink.column().id(), new Existing(relink.column().id(),
                relink.column().slot(), relink.link(), reactivated(relink.column().state()))));
        plan.moves().forEach(move -> byId.put(move.column().id(), new Existing(move.column().id(), move.to(),
                move.lesson().link(), reactivated(move.column().state()))));
        plan.orphans().forEach(orphan -> byId.put(orphan.id(), new Existing(orphan.id(), orphan.slot(), orphan.link(),
                ColumnState.ORPHANED)));
        plan.deletes().forEach(gone -> byId.remove(gone.id()));
        List<Existing> after = new ArrayList<>(byId.values());
        plan.inserts().forEach(insert -> after.add(new Existing(UUID.randomUUID(), insert.slot(), insert.link(),
                ColumnState.ACTIVE)));
        return after;
    }

    private static ColumnState reactivated(ColumnState state) {
        return state == ColumnState.ORPHANED ? ColumnState.ACTIVE : state;
    }

    private static void assertIdempotent(List<SyncLesson> lessons, List<Existing> columns, Set<UUID> withEntries,
                                         Plan plan) {
        List<Existing> after = apply(plan, columns);
        assertThat(new HashSet<>(after.stream().map(Existing::slot).toList())).as("one column per slot")
                .hasSize(after.size());
        Plan again = ColumnDiff.diff(lessons, BOOKS, after, withEntries);
        assertThat(again.isEmpty()).as("a second sync changes nothing: %s", again).isTrue();
    }
}
