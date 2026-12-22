package ua.vtc.rozklad.core.substitution.internal.effect;

import java.util.HashSet;
import java.util.List;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;
import java.util.stream.Stream;
import ua.vtc.rozklad.contracts.ChangeKind;
import ua.vtc.rozklad.core.substitution.Change;
import ua.vtc.rozklad.core.timetable.Lesson;

/**
 * Lessons of a day that an open change takes away from their teacher (cancel, replace, swap, merge,
 * block), read from rows already loaded (no query). Shared by the ranked options, the manual
 * «Інший викладач…» list and the conflict check of a new change ({@link DatedSlotChecker}): all see the same
 * busy pairs, so a teacher shown as free is not refused afterwards.
 */
public final class FreedLessons {

    private FreedLessons() {
    }

    /**
     * The lessons a change names, plus every lesson of a group at the pairs and cohorts an open BLOCK
     * covers. {@code day}: the date's scheduled lessons.
     */
    public static Set<UUID> of(List<Change> open, List<Lesson> day) {
        Set<UUID> freed = new HashSet<>();
        open.stream()
                .filter(change -> change.getKind() != ChangeKind.ROOM_CHANGE)
                .flatMap(change -> Stream.of(change.getOriginalLessonId(), change.getSwapLessonId()))
                .filter(Objects::nonNull)
                .forEach(freed::add);
        open.stream()
                .filter(change -> change.getKind() == ChangeKind.BLOCK)
                .forEach(block -> day.stream()
                        .filter(lesson -> lesson.getGroupId().equals(block.getGroupId())
                                && block.coversPair(lesson.getPairNumber())
                                && PlannedLesson.cohortsOverlap(lesson.getSubgroupNumber(), block.getSubgroupNumber()))
                        .forEach(lesson -> freed.add(lesson.getId())));
        return freed;
    }

    /**
     * The part of {@link #of} that leaves the room free too: lessons an open change takes off with nothing in their
     * place (a cancel, «Вичит.» without a replacement). Any other change leaves somebody in the room.
     */
    public static Set<UUID> withTheirRoom(List<Change> open) {
        return open.stream()
                .filter(change -> change.getKind() == ChangeKind.CANCEL
                        || change.getKind() == ChangeKind.DISCIPLINE_FINISHED
                        && change.getNewDisciplineId() == null && change.getNewTeacherId() == null)
                .map(Change::getOriginalLessonId)
                .filter(Objects::nonNull)
                .collect(Collectors.toSet());
    }
}
