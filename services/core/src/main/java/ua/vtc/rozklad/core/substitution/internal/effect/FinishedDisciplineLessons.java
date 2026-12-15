package ua.vtc.rozklad.core.substitution.internal.effect;

import java.util.EnumSet;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;
import java.util.stream.Stream;
import org.springframework.stereotype.Component;
import ua.vtc.rozklad.contracts.ChangeStatus;
import ua.vtc.rozklad.core.substitution.Change;
import ua.vtc.rozklad.core.substitution.ChangeRepository;
import ua.vtc.rozklad.core.timetable.Lesson;
import ua.vtc.rozklad.core.timetable.LessonRepository;

/**
 * «Вичит.» (DOMAIN §7): a DISCIPLINE_FINISHED change ends its discipline for the group until the end of the
 * semester, not only on its own date. When its order is published, every later base-timetable lesson of the same
 * group and discipline in the original's semester is cancelled too: for a subgroup lesson only that subgroup's, for
 * a whole-group lesson those of every cohort. An order for a particular day goes before «Вичит.», so lessons a
 * change created (a substitution, an extra pair, a block) and lessons another decision is still about (draft,
 * waiting, confirmed or declined) are left to that decision.
 */
@Component
class FinishedDisciplineLessons {

    /** Decisions that still own their lesson: only a cancelled one gives it up. */
    private static final Set<ChangeStatus> DECIDING = EnumSet.of(ChangeStatus.DRAFT,
            ChangeStatus.PENDING_CONFIRMATION, ChangeStatus.CONFIRMED, ChangeStatus.DECLINED);

    private final LessonRepository lessons;
    private final ChangeRepository changes;

    FinishedDisciplineLessons(LessonRepository lessons, ChangeRepository changes) {
        this.lessons = lessons;
        this.changes = changes;
    }

    /**
     * Later lessons a DISCIPLINE_FINISHED change takes off with its {@code original} (locked, still SCHEDULED,
     * in date order).
     * {@code taken}: lessons an earlier change of the same publication already claimed, skipped and extended with
     * the result so that two «Вичит.» rows of one discipline do not claim a lesson twice.
     */
    List<Lesson> laterLessons(Lesson original, Set<UUID> taken) {
        List<Lesson> later = lessons.lockTimetableLessonsAfter(original.getSemesterId(), original.getGroupId(),
                        original.getDisciplineId(), original.getDate()).stream()
                .filter(lesson -> original.getSubgroupNumber() == 0
                        || lesson.getSubgroupNumber() == original.getSubgroupNumber())
                .filter(lesson -> !taken.contains(lesson.getId()))
                .toList();
        if (later.isEmpty()) {
            return later;
        }
        // рядки занять уже заблоковані: рішення, створене паралельно, тут видно після його коміту
        List<UUID> ids = later.stream().map(Lesson::getId).toList();
        Set<UUID> decided = Stream.concat(changes.findAllByOriginalLessonIdIn(ids).stream()
                                .filter(other -> DECIDING.contains(other.getStatus()))
                                .map(Change::getOriginalLessonId),
                        changes.findAllBySwapLessonIdIn(ids).stream()
                                .filter(other -> DECIDING.contains(other.getStatus()))
                                .map(Change::getSwapLessonId))
                .collect(Collectors.toSet());
        List<Lesson> result = later.stream().filter(lesson -> !decided.contains(lesson.getId())).toList();
        result.forEach(lesson -> taken.add(lesson.getId()));
        return result;
    }
}
