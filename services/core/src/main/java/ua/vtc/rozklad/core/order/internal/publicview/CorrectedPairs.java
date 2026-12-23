package ua.vtc.rozklad.core.order.internal.publicview;

import java.util.ArrayList;
import java.util.Collection;
import java.util.Comparator;
import java.util.EnumSet;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.function.Function;
import java.util.stream.Collectors;
import java.util.stream.IntStream;
import java.util.stream.Stream;
import ua.vtc.rozklad.contracts.ChangeKind;
import ua.vtc.rozklad.contracts.OrderRowType;
import ua.vtc.rozklad.core.order.internal.draft.OrderTexts;
import ua.vtc.rozklad.core.order.internal.publicview.PublicChangesDto.ChangeView;
import ua.vtc.rozklad.core.order.internal.publicview.PublicChangesDto.Side;
import ua.vtc.rozklad.core.substitution.Change;
import ua.vtc.rozklad.core.timetable.Lesson;

/**
 * One row for a pair that corrections changed again. The order prints every step («СП → КМ», then «КМ → СТП»); the
 * site answers what takes place, compared with the timetable the reader knows, as the schedule does ({@code
 * LessonViewAssembler}). The first step names the lesson of the timetable, the last one what became of it. A pair
 * that got its lesson, teacher and room back has no row, one that got back all but the room is a room change. A
 * cancelled pair whose discipline stands in the timetable again is only the additional pair that brought it back,
 * and a pair cancelled again after that is only the last cancellation ({@link Decided}). Steps are followed through
 * the single lesson a change created. A swap is a step of two pairs: of the pair it fills and of the pair its
 * lesson leaves. A merge, a join or a split of subgroups, a change over several pairs (a block) and a row that
 * stands for both subgroups keep the rows after them; only a merge has no row when its one pair was cancelled or
 * given to somebody else later and did not come back. Any row leaves the pairs a later block took over to the row
 * of that block ({@link LaterBlocks}).
 */
final class CorrectedPairs {

    private static final Set<ChangeKind> OF_ONE_LESSON = EnumSet.of(ChangeKind.REPLACE_TEACHER,
            ChangeKind.REPLACE_DISCIPLINE, ChangeKind.DISCIPLINE_FINISHED, ChangeKind.CANCEL, ChangeKind.ADDITIONAL,
            ChangeKind.ROOM_CHANGE, ChangeKind.SWAP);

    private static final Set<Integer> BOTH_SUBGROUPS = Set.of(1, 2);

    private CorrectedPairs() {
    }

    /** A row of the page and the change behind it ({@code null} for a row of an imported paper order). */
    record Row(String groupCode, Change change, ChangeView view) {
    }

    /**
     * {@code created}: the lessons the changes of the rows created; {@code standing}: the lessons that take place that
     * day; {@code roomName}: asked only for the room of the timetable of a lesson that came back into another one.
     */
    static List<Row> lastState(List<Row> rows, Collection<Lesson> created, Collection<Lesson> standing,
            Function<UUID, String> roomName) {
        Map<UUID, Row> steps = rows.stream().filter(CorrectedPairs::isAboutOneLesson)
                .collect(Collectors.toMap(CorrectedPairs::stepId, Function.identity(), (first, second) -> first));
        Map<UUID, UUID> creators = creatorsOfSingleLessons(created);
        Map<UUID, Row> earlier = new HashMap<>();
        Set<UUID> changedAgain = new HashSet<>();
        steps.forEach((id, step) -> {
            Row previous = steps.get(creators.get(decidedLesson(step)));
            if (previous != null && previous != step) {
                earlier.put(id, previous);
                changedAgain.add(stepId(previous));
            }
        });
        Map<UUID, Pair> pairs = new HashMap<>();
        steps.forEach((id, step) -> {
            if (!changedAgain.contains(id)) {
                Pair pair = Pair.endingWith(step, earlier);
                pair.steps().forEach(member -> pairs.put(stepId(member), pair));
            }
        });
        List<Decided> inForce = Decided.cancellationsInForce(Stream.concat(
                pairs.values().stream().distinct().map(Pair::decided),
                rows.stream().map(CorrectedPairs::ofBothSubgroups)).flatMap(Optional::stream).toList(), standing);
        Set<UUID> undoneMerges = rows.stream().map(Row::change)
                .filter(change -> change != null && change.getKind() == ChangeKind.MERGE_SUBGROUPS).map(Change::getId)
                .filter(merge -> pairs.values().stream().anyMatch(pair -> !pair.isLessonOfTheTimetable()
                        && merge.equals(creators.get(decidedLesson(pair.steps().getFirst())))))
                .collect(Collectors.toSet());

        LaterBlocks laterBlocks = LaterBlocks.of(rows, created);
        List<Row> result = new ArrayList<>(rows.size());
        Set<Pair> shown = new HashSet<>();
        for (Row row : rows) {
            Pair pair = isAboutOneLesson(row) ? pairs.get(stepId(row)) : null;
            boolean outdated = (pair == null ? ofBothSubgroups(row) : pair.decided())
                    .filter(decided -> decided.isOutdated(inForce, standing)).isPresent();
            if (pair == null) {
                if (!outdated && (row.change() == null || !undoneMerges.contains(row.change().getId()))) {
                    result.addAll(laterBlocks.leave(row));
                }
            } else if (shown.add(pair) && !pair.isAsInTheTimetable() && !outdated) {
                result.addAll(laterBlocks.leave(pair.row(roomName)));
            }
        }
        return result;
    }

    /** A row merged from both subgroups keeps the change of the first one only: it cannot be followed. */
    private static boolean isAboutOneLesson(Row row) {
        Change change = row.change();
        return change != null && OF_ONE_LESSON.contains(change.getKind()) && !change.joinsSubgroups()
                && change.getPairFrom() == change.getPairTo()
                && (change.getSubgroupNumber() == 0 || row.view().subgroupNote() != null);
    }

    /**
     * One row of the order that cancels or adds a pair of each subgroup; its change is that of the first of them, so
     * a joined text («КМ/СП», two disciplines) says nothing.
     */
    private static Optional<Decided> ofBothSubgroups(Row row) {
        Change change = row.change();
        if (change == null || change.getSubgroupNumber() == 0 || row.view().subgroupNote() != null
                || change.getPairFrom() != change.getPairTo()) {
            return Optional.empty();
        }
        boolean cancelled = isCancelled(row);
        String discipline = (cancelled ? row.view().from() : row.view().to()).discipline();
        return (cancelled || change.getKind() == ChangeKind.ADDITIONAL) && discipline != null
                && !discipline.contains("/") ? Optional.of(new Decided(row, BOTH_SUBGROUPS,
                        cancelled ? cancelledDiscipline(row) : change.getNewDisciplineId())) : Optional.empty();
    }

    private static UUID cancelledDiscipline(Row row) {
        return isLeftByAMove(row) ? row.change().getNewDisciplineId() : row.change().getOrigDisciplineId();
    }

    private static boolean isCancelled(Row row) {
        Change change = row.change();
        return change.getKind() == ChangeKind.CANCEL || isLeftByAMove(row)
                || change.getKind() == ChangeKind.DISCIPLINE_FINISHED && change.getNewDisciplineId() == null;
    }

    /** «Пари не буде» in the pair the lesson of a swap leaves: the second row of the same change. */
    private static boolean isLeftByAMove(Row row) {
        return row.change().getKind() == ChangeKind.SWAP && row.view().rowType() == OrderRowType.CANCELLATION;
    }

    /** The lesson the step is about; of the second row of a swap, the one that leaves its pair. */
    private static UUID decidedLesson(Row step) {
        return isLeftByAMove(step) ? step.change().getSwapLessonId() : step.change().getOriginalLessonId();
    }

    /** The change of the row; the second row of a swap goes by the lesson that leaves its pair. */
    private static UUID stepId(Row row) {
        return isLeftByAMove(row) ? row.change().getSwapLessonId() : row.change().getId();
    }

    private static Map<UUID, UUID> creatorsOfSingleLessons(Collection<Lesson> created) {
        Map<UUID, UUID> creators = new HashMap<>();
        created.stream().collect(Collectors.groupingBy(Lesson::getChangeId)).forEach((changeId, lessons) -> {
            if (lessons.size() == 1) {
                creators.put(lessons.getFirst().getId(), changeId);
            }
        });
        return creators;
    }

    /**
     * Pairs whose lessons a later block took over («Заміна», then «1–3 пари · Блок»). A block names no original lesson,
     * so its trace is a cancelled lesson in its pairs that no other change of the list decided about; a lesson another
     * change decided about shares the fate of the lesson that change put into the pair.
     */
    private record LaterBlocks(List<Change> blocks, Map<UUID, List<Lesson>> createdBy, Map<UUID, Change> decidedBy) {

        static LaterBlocks of(List<Row> rows, Collection<Lesson> created) {
            List<Change> changes = rows.stream().map(Row::change).filter(Objects::nonNull).distinct().toList();
            Map<UUID, Change> decidedBy = new HashMap<>();
            changes.forEach(change -> Stream.of(change.getOriginalLessonId(), change.getSwapLessonId())
                    .filter(Objects::nonNull).forEach(lessonId -> decidedBy.put(lessonId, change)));
            return new LaterBlocks(changes.stream().filter(change -> change.getKind() == ChangeKind.BLOCK).toList(),
                    created.stream().collect(Collectors.groupingBy(Lesson::getChangeId)), decidedBy);
        }

        /** The row without the pairs taken over: itself, none, or one row per run of the pairs that are left. */
        List<Row> leave(Row row) {
            Change change = row.change();
            if (change == null || isLeftByAMove(row) || row.view().rowType() == OrderRowType.AS_SCHEDULED) {
                return List.of(row);
            }
            boolean ofBothSubgroups = change.getSubgroupNumber() != 0 && row.view().subgroupNote() == null;
            List<Integer> left = IntStream.rangeClosed(change.getPairFrom(), change.getPairTo())
                    .filter(pair -> !isTaken(change, pair, ofBothSubgroups)).boxed().toList();
            if (left.size() == change.pairCount()) {
                return List.of(row);
            }
            List<Row> runs = new ArrayList<>();
            for (int from = 0, to = 0; from < left.size(); from = ++to) {
                while (to + 1 < left.size() && left.get(to + 1) == left.get(to) + 1) {
                    to++;
                }
                runs.add(new Row(row.groupCode(), change,
                        row.view().inPairs(OrderTexts.pairLabel(left.get(from), left.get(to)))));
            }
            return runs;
        }

        /** Every lesson the change put into the pair went to a block ({@code byWholeGroup}: of the whole group). */
        private boolean isTaken(Change change, int pair, boolean byWholeGroup) {
            List<Lesson> lessons = createdBy.getOrDefault(change.getId(), List.of()).stream()
                    .filter(lesson -> lesson.getPairNumber() == pair).toList();
            return !lessons.isEmpty() && lessons.stream().allMatch(lesson -> {
                Change next = decidedBy.get(lesson.getId());
                return next != null ? isTaken(next, pair, byWholeGroup)
                        : !lesson.isScheduled() && blocks.stream().anyMatch(block -> covers(block, lesson, byWholeGroup));
            });
        }

        private static boolean covers(Change block, Lesson lesson, boolean byWholeGroup) {
            return !block.getId().equals(lesson.getChangeId()) && block.getGroupId().equals(lesson.getGroupId())
                    && block.coversPair(lesson.getPairNumber())
                    && (block.getSubgroupNumber() == 0 || !byWholeGroup
                            && (lesson.getSubgroupNumber() == 0
                                    || lesson.getSubgroupNumber() == block.getSubgroupNumber()));
        }
    }

    /** A pair of a discipline that an order cancelled or added ({@code row}: its last decision), and for whom. */
    private record Decided(Row row, Set<Integer> cohorts, UUID disciplineId) {

        private static final Comparator<Decided> CHRONOLOGICAL = Comparator.comparing(
                (Decided decided) -> decided.row().change().getCreatedAt(),
                Comparator.nullsFirst(Comparator.naturalOrder())).thenComparing(decided -> stepId(decided.row()));

        /**
         * The cancellations the page has to name: everybody the others were about has the same discipline in the pair
         * again or reads of a later cancellation of it.
         */
        static List<Decided> cancellationsInForce(List<Decided> all, Collection<Lesson> standing) {
            List<Decided> kept = new ArrayList<>();
            all.stream().filter(one -> isCancelled(one.row())).sorted(CHRONOLOGICAL.reversed()).forEach(one -> {
                if (!one.cohorts().stream().allMatch(cohort -> one.isBack(cohort, standing)
                        || kept.stream().anyMatch(later -> later.isAbout(one, cohort)))) {
                    kept.add(one);
                }
            });
            return kept;
        }

        /** A cancellation that is not in force, or an added pair nobody has any more: the page names its cancellation. */
        boolean isOutdated(List<Decided> inForce, Collection<Lesson> standing) {
            return isCancelled(row) ? !inForce.contains(this)
                    : cohorts.stream().allMatch(cohort -> !isBack(cohort, standing)
                            && inForce.stream().anyMatch(cancelled -> cancelled.isAbout(this, cohort)));
        }

        /** An order put the discipline into the pair of the cohort, and it takes place. */
        private boolean isBack(int cohort, Collection<Lesson> standing) {
            return standing.stream().anyMatch(lesson -> lesson.getChangeId() != null
                    && lesson.getGroupId().equals(row.change().getGroupId())
                    && lesson.getDisciplineId().equals(disciplineId)
                    && Integer.toString(lesson.getPairNumber()).equals(row.view().pairLabel())
                    && (lesson.getSubgroupNumber() == 0 || lesson.getSubgroupNumber() == cohort));
        }

        private boolean isAbout(Decided other, int cohort) {
            return cohorts.contains(cohort) && Objects.equals(disciplineId, other.disciplineId)
                    && row.change().getGroupId().equals(other.row.change().getGroupId())
                    && row.view().pairLabel().equals(other.row.view().pairLabel());
        }
    }

    /** The steps of one pair in the order they were made. */
    private record Pair(List<Row> steps) {

        static Pair endingWith(Row last, Map<UUID, Row> earlier) {
            List<Row> steps = new ArrayList<>();
            for (Row step = last; step != null; step = earlier.get(stepId(step))) {
                steps.addFirst(step);
            }
            return new Pair(List.copyOf(steps));
        }

        Row row(Function<UUID, String> roomName) {
            if (steps.size() == 1) {
                return steps.getFirst();
            }
            ChangeView first = steps.getFirst().view();
            ChangeView last = steps.getLast().view();
            ChangeView view;
            if (isCancelled()) {
                view = new ChangeView(last.pairLabel(), last.rowType(), isAdditional() ? last.from() : first.from(),
                        last.reasonText(), last.to(), last.room(), last.subgroupNote(), last.orderNumber(), null);
            } else if (isLessonOfTheTimetable()) {
                view = new ChangeView(last.pairLabel(), OrderRowType.ROOM_CHANGE, withoutMark(first.from()), null,
                        new Side(null, null), last.room(), last.subgroupNote(), last.orderNumber(),
                        first.previousRoom() != null ? first.previousRoom()
                                : roomName.apply(steps.getFirst().change().getOrigRoomId()));
            } else {
                ChangeView lesson = lesson().view();
                view = new ChangeView(last.pairLabel(), isAdditional() ? OrderRowType.ADDITIONAL : lesson.rowType(),
                        first.from(), isAdditional() ? first.reasonText() : lesson.reasonText(), lesson.to(),
                        last.room(), lesson.subgroupNote(), last.orderNumber(), null);
            }
            return new Row(steps.getLast().groupCode(), steps.getLast().change(), view);
        }

        /** The last step that decided on the lesson itself; {@code null} when only the room changed. */
        private Row lesson() {
            return steps.reversed().stream().filter(step -> step.change().getKind() != ChangeKind.ROOM_CHANGE)
                    .findFirst().orElse(null);
        }

        private boolean isAdditional() {
            return steps.getFirst().change().getKind() == ChangeKind.ADDITIONAL;
        }

        boolean isCancelled() {
            return CorrectedPairs.isCancelled(steps.getLast());
        }

        boolean isAsInTheTimetable() {
            return steps.size() > 1 && isLessonOfTheTimetable()
                    && Objects.equals(steps.getFirst().change().getOrigRoomId(),
                            firstKnown(last().getNewRoomId(), last().getOrigRoomId()));
        }

        /** The discipline and the teacher are those the pair had before its first step; the room may differ. */
        boolean isLessonOfTheTimetable() {
            Change first = steps.getFirst().change();
            Row lesson = lesson();
            if (isCancelled() || isAdditional() || lesson != null && lesson.change().splitsSubgroups()) {
                return false;
            }
            return Objects.equals(first.getOrigDisciplineId(), disciplineId())
                    && Objects.equals(first.getOrigTeacherId(), lesson == null ? first.getOrigTeacherId()
                            : firstKnown(lesson.change().getNewTeacherId(), lesson.change().getOrigTeacherId()));
        }

        /** Of a cancelled pair the lesson of the timetable or the one the order had added, of an added pair its last. */
        Optional<Decided> decided() {
            if (!isCancelled() && !isAdditional()) {
                return Optional.empty();
            }
            Row step = isAdditional() ? steps.getLast() : steps.getFirst();
            UUID discipline = isCancelled() ? cancelledDiscipline(step) : disciplineId();
            int subgroup = last().getSubgroupNumber();
            return Optional.of(new Decided(steps.getLast(), subgroup == 0 ? BOTH_SUBGROUPS : Set.of(subgroup),
                    discipline));
        }

        private UUID disciplineId() {
            Change change = lesson() == null ? last() : lesson().change();
            return firstKnown(change.getNewDisciplineId(), change.getOrigDisciplineId());
        }

        private Change last() {
            return steps.getLast().change();
        }

        /** A room-change row has its subgroup in the note only; the row of a substitution also marks the teacher. */
        private static Side withoutMark(Side side) {
            return side.teacher() == null ? side
                    : new Side(side.discipline(), side.teacher().replace(OrderTexts.ONE_SUBGROUP, ""));
        }

        private static UUID firstKnown(UUID changed, UUID before) {
            return changed != null ? changed : before;
        }
    }
}
