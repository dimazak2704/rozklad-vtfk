package ua.vtc.rozklad.core.journal.internal;

import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Stream;
import ua.vtc.rozklad.core.journal.ColumnState;
import ua.vtc.rozklad.core.journal.JournalColumn;
import ua.vtc.rozklad.core.journal.JournalColumn.LessonLink;

/**
 * The pure diff of the column sync (design §4, §11.3): the SCHEDULED lessons of a group in a date range against the
 * LESSON columns of the group's gradebooks in that range. A slot is (gradebook, date, pair, subgroup); a lesson goes
 * to the gradebook of its discipline.
 * <ul>
 *   <li>A slot with a lesson and a column: the column is linked to the lesson and takes its snapshot (a replaced
 *   teacher, a room change, a republication that recreated the lesson, an online flip); an orphaned column is
 *   active again.</li>
 *   <li>A lesson whose change replaced the lesson a column is linked to, in another slot of the same gradebook,
 *   one to one (SWAP, a moved pair): the column moves there with its data.</li>
 *   <li>A slot with a lesson only: a new column (future pairs too).</li>
 *   <li>A column whose slot has no lesson: deleted when it has no entries, otherwise ORPHANED (data is never
 *   deleted by the sync). Only entries count as data (§11.3).</li>
 * </ul>
 * Running the diff on its own result gives an empty plan.
 */
final class ColumnDiff {

    private static final Comparator<SyncLesson> LESSON_ORDER = Comparator.comparing(SyncLesson::date)
            .thenComparingInt(SyncLesson::pair).thenComparingInt(SyncLesson::subgroup)
            .thenComparing(SyncLesson::lessonId);

    private ColumnDiff() {
    }

    /**
     * Columns whose slot has no lesson: only they can lose their pair, so only their entries need counting before
     * {@link #diff}.
     */
    static Set<UUID> vanishing(Collection<SyncLesson> lessons, Map<UUID, UUID> gradebookByDiscipline,
                               Collection<Existing> columns) {
        Set<Slot> slots = new HashSet<>(lessonsBySlot(lessons, gradebookByDiscipline).keySet());
        Set<UUID> ids = new LinkedHashSet<>();
        columns.stream().filter(column -> !slots.contains(column.slot())).forEach(column -> ids.add(column.id()));
        return ids;
    }

    /**
     * @param gradebookByDiscipline the group's gradebooks of the semester; lessons of other disciplines are skipped
     * @param columns               the LESSON columns of those gradebooks in the synced range
     * @param withEntries           ids of columns that hold entries
     */
    static Plan diff(Collection<SyncLesson> lessons, Map<UUID, UUID> gradebookByDiscipline,
                     Collection<Existing> columns, Set<UUID> withEntries) {
        Map<Slot, SyncLesson> lessonBySlot = lessonsBySlot(lessons, gradebookByDiscipline);
        Map<Slot, Existing> columnBySlot = new HashMap<>();
        columns.forEach(column -> columnBySlot.put(column.slot(), column));

        List<Relink> relinks = new ArrayList<>();
        List<SyncLesson> newLessons = new ArrayList<>();
        Map<SyncLesson, Slot> slotOf = new HashMap<>();
        lessonBySlot.forEach((slot, lesson) -> {
            slotOf.put(lesson, slot);
            Existing column = columnBySlot.get(slot);
            if (column == null) {
                newLessons.add(lesson);
            } else if (!column.link().equals(lesson.link()) || column.state() == ColumnState.ORPHANED) {
                relinks.add(new Relink(column, lesson.link()));
            }
        });
        List<Existing> gone = columns.stream().filter(column -> !lessonBySlot.containsKey(column.slot()))
                .sorted(Comparator.comparing((Existing column) -> column.slot().date())
                        .thenComparingInt(column -> column.slot().pair())
                        .thenComparingInt(column -> column.slot().subgroup()))
                .toList();

        List<Move> moves = moves(newLessons, slotOf, gone);
        Set<UUID> moved = new HashSet<>();
        Set<SyncLesson> movedInto = new HashSet<>();
        moves.forEach(move -> {
            moved.add(move.column().id());
            movedInto.add(move.lesson());
        });

        List<Insert> inserts = newLessons.stream().filter(lesson -> !movedInto.contains(lesson))
                .map(lesson -> new Insert(slotOf.get(lesson), lesson.link()))
                .toList();
        List<Existing> orphans = new ArrayList<>();
        List<Existing> deletes = new ArrayList<>();
        for (Existing column : gone) {
            if (moved.contains(column.id())) {
                continue;
            }
            if (!withEntries.contains(column.id())) {
                deletes.add(column);
            } else if (column.state() != ColumnState.ORPHANED) {
                orphans.add(column);
            }
        }
        return new Plan(inserts, relinks, moves, orphans, deletes);
    }

    /**
     * A new lesson follows a gone column of its gradebook when that column is linked to the lesson itself or to a
     * lesson its change replaced, and the mapping is one to one: the lesson has one such column and the column one
     * such lesson. A MERGE of two subgroup pairs into one whole-group pair is two to one, so it moves nothing.
     */
    private static List<Move> moves(List<SyncLesson> newLessons, Map<SyncLesson, Slot> slotOf, List<Existing> gone) {
        Map<UUID, List<Existing>> goneByLesson = new HashMap<>();
        for (Existing column : gone) {
            if (column.link().lessonId() != null) {
                goneByLesson.computeIfAbsent(column.link().lessonId(), id -> new ArrayList<>()).add(column);
            }
        }
        Map<SyncLesson, List<Existing>> candidates = new LinkedHashMap<>();
        Map<UUID, Integer> claims = new HashMap<>();
        for (SyncLesson lesson : newLessons) {
            UUID gradebookId = slotOf.get(lesson).gradebookId();
            List<Existing> found = lesson.sources()
                    .flatMap(source -> goneByLesson.getOrDefault(source, List.of()).stream())
                    .filter(column -> column.slot().gradebookId().equals(gradebookId))
                    .distinct()
                    .toList();
            if (!found.isEmpty()) {
                candidates.put(lesson, found);
                found.forEach(column -> claims.merge(column.id(), 1, Integer::sum));
            }
        }
        List<Move> moves = new ArrayList<>();
        candidates.forEach((lesson, found) -> {
            if (found.size() == 1 && claims.get(found.getFirst().id()) == 1) {
                moves.add(new Move(found.getFirst(), slotOf.get(lesson), lesson));
            }
        });
        return moves;
    }

    private static Map<Slot, SyncLesson> lessonsBySlot(Collection<SyncLesson> lessons,
                                                       Map<UUID, UUID> gradebookByDiscipline) {
        Map<Slot, SyncLesson> bySlot = new LinkedHashMap<>();
        lessons.stream().sorted(LESSON_ORDER).forEach(lesson -> {
            UUID gradebookId = gradebookByDiscipline.get(lesson.disciplineId());
            if (gradebookId != null) {
                // два заняття в одному слоті когорти виключають обмеження розкладу; про всяк випадок — перше
                bySlot.putIfAbsent(new Slot(gradebookId, lesson.date(), lesson.pair(), lesson.subgroup()), lesson);
            }
        });
        return bySlot;
    }

    /** A LESSON column's place: the gradebook, the date, the pair and the subgroup (0 = the whole group). */
    record Slot(UUID gradebookId, LocalDate date, int pair, int subgroup) {
    }

    /** A LESSON column as the diff needs it. */
    record Existing(UUID id, Slot slot, LessonLink link, ColumnState state) {

        static Existing of(JournalColumn column) {
            return new Existing(column.getId(), new Slot(column.getGradebookId(), column.getSlotDate(),
                    column.getSlotPair(), column.getSubgroupNumber()), column.lessonLink(), column.getState());
        }
    }

    record Insert(Slot slot, LessonLink link) {
    }

    /** Link the column to the lesson now in its slot; an orphaned column becomes active. */
    record Relink(Existing column, LessonLink link) {
    }

    /** Move the column with its data to the lesson's slot. */
    record Move(Existing column, Slot to, SyncLesson lesson) {
    }

    record Plan(List<Insert> inserts, List<Relink> relinks, List<Move> moves, List<Existing> orphans,
                List<Existing> deletes) {

        boolean isEmpty() {
            return inserts.isEmpty() && relinks.isEmpty() && moves.isEmpty() && orphans.isEmpty() && deletes.isEmpty();
        }

        /** Gradebooks whose columns the plan changes (their revision grows). */
        Set<UUID> changedGradebooks() {
            Set<UUID> ids = new LinkedHashSet<>();
            inserts.forEach(insert -> ids.add(insert.slot().gradebookId()));
            Stream.of(relinks.stream().map(Relink::column), moves.stream().map(Move::column), orphans.stream(),
                            deletes.stream())
                    .flatMap(columns -> columns)
                    .map(column -> column.slot().gradebookId())
                    .filter(Objects::nonNull)
                    .forEach(ids::add);
            return ids;
        }
    }
}
