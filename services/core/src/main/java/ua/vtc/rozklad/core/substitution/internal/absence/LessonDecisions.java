package ua.vtc.rozklad.core.substitution.internal.absence;

import java.time.LocalDate;
import java.util.Collection;
import java.util.Comparator;
import java.util.EnumSet;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;
import org.springframework.stereotype.Component;
import ua.vtc.rozklad.contracts.ChangeKind;
import ua.vtc.rozklad.contracts.ChangeStatus;
import ua.vtc.rozklad.core.substitution.Change;
import ua.vtc.rozklad.core.substitution.ChangeRepository;
import ua.vtc.rozklad.core.substitution.internal.effect.PlannedLesson;
import ua.vtc.rozklad.core.timetable.Lesson;

/**
 * The current decision about each lesson: the not cancelled change made for it; the live change that
 * takes it off as its second lesson ({@link Change#getSwapLessonId()}: moved by a swap, merged or joined
 * with the other subgroup's; once declined it says nothing about that lesson); or a block that covers its
 * pair. A published block took off the lessons it covered, so a lesson that still takes place in its
 * pairs (the block's own ones) is not decided by it. A live decision (open or applied) wins over declined ones
 * whatever their age: a declined change asked again is the decision even when a newer change was declined
 * meanwhile. Only a lesson whose changes are all declined needs a decision again (the newest decline is shown).
 */
@Component
public class LessonDecisions {

    private static final EnumSet<ChangeStatus> LIVE = EnumSet.complementOf(EnumSet.of(ChangeStatus.CANCELLED));

    private final ChangeRepository changes;

    public LessonDecisions(ChangeRepository changes) {
        this.changes = changes;
    }

    public Map<UUID, Change> of(Collection<Lesson> lessons) {
        if (lessons.isEmpty()) {
            return Map.of();
        }
        Map<UUID, Change> decisions = new HashMap<>();
        changes.findAllByOriginalLessonIdIn(lessons.stream().map(Lesson::getId).toList()).stream()
                .filter(change -> LIVE.contains(change.getStatus()))
                .forEach(change -> decisions.merge(change.getOriginalLessonId(), change, LessonDecisions::current));

        LocalDate from = lessons.stream().map(Lesson::getDate).min(Comparator.naturalOrder()).orElseThrow();
        LocalDate to = lessons.stream().map(Lesson::getDate).max(Comparator.naturalOrder()).orElseThrow();
        List<Change> dated = changes.findAllByDateBetweenAndStatusIn(from, to, LIVE);
        Set<UUID> ids = lessons.stream().map(Lesson::getId).collect(Collectors.toSet());
        dated.stream()
                .filter(change -> change.getStatus() != ChangeStatus.DECLINED && ids.contains(change.getSwapLessonId()))
                .forEach(change -> decisions.merge(change.getSwapLessonId(), change, LessonDecisions::current));
        List<Change> blocks = dated.stream()
                .filter(change -> change.getKind() == ChangeKind.BLOCK)
                .toList();
        for (Lesson lesson : lessons) {
            if (needsDecision(decisions.get(lesson.getId()))) {
                blockCovering(lesson, blocks)
                        .ifPresent(block -> decisions.merge(lesson.getId(), block, LessonDecisions::current));
            }
        }
        return decisions;
    }

    /** {@code true} when nobody has decided about the lesson yet, or the teacher declined. */
    public static boolean needsDecision(Change decision) {
        return decision == null || decision.getStatus() == ChangeStatus.DECLINED;
    }

    /**
     * {@code true} when {@code lesson} of an absent teacher has nobody to teach it: it needs a decision, or its
     * open decision still counts on the absent teacher. That is a new room only, or another discipline that he
     * teaches himself (alone or as one of a split): neither answers his absence. Such a change stays the
     * lesson's one open decision, so it is cancelled before the lesson is covered.
     */
    public static boolean leavesUncovered(Lesson lesson, Change decision) {
        return needsDecision(decision) || decision.isOpen() && keepsTeacher(lesson, decision);
    }

    /**
     * Only a change made for the lesson itself. The teacher of a change's second lesson (a swap, merge or join) is
     * its substitute: his absence at the change's pair is reported as an absent substitute's.
     */
    private static boolean keepsTeacher(Lesson lesson, Change decision) {
        return lesson.getId().equals(decision.getOriginalLessonId())
                && (decision.getKind() == ChangeKind.ROOM_CHANGE || decision.assigns(lesson.getTeacherId()));
    }

    private static Optional<Change> blockCovering(Lesson lesson, List<Change> blocks) {
        return blocks.stream()
                .filter(block -> block.getStatus() != ChangeStatus.APPLIED || !lesson.isScheduled())
                .filter(block -> block.getDate().equals(lesson.getDate())
                        && block.getGroupId().equals(lesson.getGroupId())
                        && block.coversPair(lesson.getPairNumber())
                        && PlannedLesson.cohortsOverlap(block.getSubgroupNumber(), lesson.getSubgroupNumber()))
                .reduce(LessonDecisions::current);
    }

    /** The live one of two decisions about a lesson, else the newer one. */
    private static Change current(Change first, Change second) {
        boolean firstDeclined = first.getStatus() == ChangeStatus.DECLINED;
        if (firstDeclined != (second.getStatus() == ChangeStatus.DECLINED)) {
            return firstDeclined ? second : first;
        }
        return first.getCreatedAt().isAfter(second.getCreatedAt()) ? first : second;
    }
}
