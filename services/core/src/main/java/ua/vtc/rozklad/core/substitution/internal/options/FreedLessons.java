package ua.vtc.rozklad.core.substitution.internal.options;

import java.util.HashSet;
import java.util.List;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Stream;
import ua.vtc.rozklad.contracts.ChangeKind;
import ua.vtc.rozklad.core.substitution.Change;
import ua.vtc.rozklad.core.substitution.internal.effect.PlannedLesson;
import ua.vtc.rozklad.core.timetable.Lesson;

/**
 * Lessons of a day that an open change takes away from their teacher (cancel, replace, swap, merge,
 * block), read from rows already loaded (no query). Shared by the ranked options and the manual
 * «Інший викладач…» list, so both see the same busy pairs and say the same words about a teacher's day.
 */
final class FreedLessons {

    private FreedLessons() {
    }

    /**
     * The lessons a change names, plus every lesson of a group at the pairs and cohorts an open BLOCK
     * covers. {@code day}: the date's scheduled lessons.
     */
    static Set<UUID> of(List<Change> open, List<Lesson> day) {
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
}
