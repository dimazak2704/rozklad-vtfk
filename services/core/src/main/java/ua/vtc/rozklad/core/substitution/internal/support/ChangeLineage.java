package ua.vtc.rozklad.core.substitution.internal.support;

import java.util.ArrayList;
import java.util.Collection;
import java.util.EnumSet;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import java.util.function.Function;
import java.util.stream.Collectors;
import java.util.stream.Stream;
import ua.vtc.rozklad.contracts.ChangeKind;
import ua.vtc.rozklad.contracts.ChangeStatus;
import ua.vtc.rozklad.core.substitution.Change;
import ua.vtc.rozklad.core.timetable.Lesson;
import ua.vtc.rozklad.core.timetable.LessonRepository;

/**
 * Which change created the original lesson of another change, among a set of confirmed and applied
 * changes (one lesson lookup). A later change may decide about a lesson an earlier change created
 * (an amendment cancels or re-assigns a substitute's pair): then the earlier substitution did not
 * happen. Changes in between that keep the lesson's teacher (a new room, a move into another pair, a merge with
 * the other subgroup) are looked through. A change that joins both
 * subgroups into one whole-group pair also decides about the other subgroup's lesson: its teacher and the change
 * behind that lesson are tracked too ({@link #joinedTeacherOf}, {@link #joinedSourceOf}). A block names no lesson:
 * the lessons of changes it takes over are found by its group, date, cohort and pairs. Used by the teacher
 * statistics and by the cover burden of the substitute ranking.
 */
public final class ChangeLineage {

    private static final Set<ChangeKind> TAKES_OVER = EnumSet.of(ChangeKind.REPLACE_TEACHER,
            ChangeKind.REPLACE_DISCIPLINE, ChangeKind.DISCIPLINE_FINISHED);

    private final Collection<Change> changes;
    private final Map<UUID, Change> byId;
    private final Map<UUID, UUID> creatorOfLesson;
    private final Map<UUID, UUID> teacherOfLesson;
    /** Lessons created by changes of the set that a block of the set took over. */
    private final List<Lesson> takenByBlocks;

    private ChangeLineage(Collection<Change> changes, Map<UUID, Change> byId, Map<UUID, UUID> creatorOfLesson,
                          Map<UUID, UUID> teacherOfLesson, List<Lesson> takenByBlocks) {
        this.changes = changes;
        this.byId = byId;
        this.creatorOfLesson = creatorOfLesson;
        this.teacherOfLesson = teacherOfLesson;
        this.takenByBlocks = takenByBlocks;
    }

    public static ChangeLineage of(Collection<Change> done, LessonRepository lessons) {
        Set<UUID> named = done.stream().flatMap(change -> Stream.of(change.getOriginalLessonId(),
                        change.getSwapLessonId()))
                .filter(Objects::nonNull)
                .collect(Collectors.toSet());
        List<Change> blocks = done.stream().filter(change -> change.getKind() == ChangeKind.BLOCK).toList();
        Set<UUID> besideBlocks = done.stream().filter(change -> change.getKind() != ChangeKind.BLOCK)
                .filter(change -> blocks.stream().anyMatch(block -> sameGroupDay(block, change)))
                .map(Change::getId)
                .collect(Collectors.toSet());
        Map<UUID, UUID> creators = new HashMap<>();
        Map<UUID, UUID> teachers = new HashMap<>();
        List<Lesson> takenByBlocks = new ArrayList<>();
        if (!named.isEmpty() || !besideBlocks.isEmpty()) {
            for (Lesson lesson : lessons.findAllByIdInOrChangeIdIn(named, besideBlocks)) {
                if (besideBlocks.contains(lesson.getChangeId()) && !named.contains(lesson.getId())
                        && blocks.stream().anyMatch(block -> takes(block, lesson))) {
                    takenByBlocks.add(lesson);
                }
                if (lesson.getChangeId() != null) {
                    creators.put(lesson.getId(), lesson.getChangeId());
                }
                if (lesson.getTeacherId() != null) {
                    teachers.put(lesson.getId(), lesson.getTeacherId());
                }
            }
        }
        return new ChangeLineage(done, done.stream().collect(Collectors.toMap(Change::getId, Function.identity())),
                creators, teachers, takenByBlocks);
    }

    private static boolean sameGroupDay(Change block, Change change) {
        return block.getGroupId().equals(change.getGroupId()) && block.getDate().equals(change.getDate());
    }

    /**
     * A published block has cancelled the lessons of its cohort in its pairs, a confirmed one is going to. A lesson
     * nobody else decided about is asked here, so a cancelled one was cancelled by the block.
     */
    private static boolean takes(Change block, Lesson lesson) {
        return block.getGroupId().equals(lesson.getGroupId()) && block.getDate().equals(lesson.getDate())
                && block.coversPair(lesson.getPairNumber())
                && (block.getSubgroupNumber() == 0 || lesson.getSubgroupNumber() == 0
                || block.getSubgroupNumber() == lesson.getSubgroupNumber())
                && lesson.isScheduled() == (block.getStatus() == ChangeStatus.CONFIRMED);
    }

    /** A substitute and the substitution that gave him the pair. */
    public record Cover(UUID changeId, UUID teacherId) {
    }

    /** The teacher takes a colleague's pair (same or another discipline). */
    public static boolean takesOver(Change change) {
        return !takingOver(change).isEmpty();
    }

    /**
     * Teachers who take a colleague's pair in the change: the new teacher, and for a split into subgroups also
     * the teacher of subgroup 2 (each takes one cover); empty for kinds that are not a takeover.
     */
    public static List<UUID> takingOver(Change change) {
        if (!TAKES_OVER.contains(change.getKind()) || change.getOrigTeacherId() == null) {
            return List.of();
        }
        return change.assignedTeacherIds().stream()
                .filter(teacher -> !teacher.equals(change.getOrigTeacherId()))
                .toList();
    }

    /**
     * The nearest earlier change behind this one's lesson, looking through room changes and moves; {@code null} for a
     * timetable lesson.
     */
    public Change sourceOf(Change change) {
        return lookingThroughMoves(parentOf(change.getOriginalLessonId()));
    }

    /**
     * The nearest earlier change behind a lesson, looking through room changes and moves; {@code null} for a
     * timetable lesson.
     */
    public Change sourceOf(Lesson lesson) {
        return lookingThroughMoves(lesson.getChangeId() == null ? null : byId.get(lesson.getChangeId()));
    }

    /**
     * {@link #sourceOf(Change)} for the other subgroup's lesson a change joins into one whole-group pair; {@code null}
     * for a timetable lesson or a change that joins nothing.
     */
    public Change joinedSourceOf(Change change) {
        return change.joinsSubgroups() ? lookingThroughMoves(parentOf(change.getJoinLessonId())) : null;
    }

    /** The teacher of the other subgroup's lesson a change joins (he misses the pair too); else {@code null}. */
    public UUID joinedTeacherOf(Change change) {
        return change.joinsSubgroups() ? teacherOfLesson.get(change.getJoinLessonId()) : null;
    }

    private Change lookingThroughMoves(Change parent) {
        Change source = parent;
        Set<UUID> seen = new HashSet<>();
        while (source != null && seen.add(source.getId())) {
            Change further = parentOf(keptLessonOf(source));
            if (further == null) {
                break;
            }
            source = further;
        }
        return source;
    }

    /** The lesson whose teacher goes on teaching it in the lesson the change created; {@code null} for other kinds. */
    private static UUID keptLessonOf(Change change) {
        return switch (change.getKind()) {
            case ROOM_CHANGE -> change.getOriginalLessonId();
            case SWAP, MERGE_SUBGROUPS -> change.getSwapLessonId();
            default -> null;
        };
    }

    /**
     * Covers that a later change of the set re-decided or a block took over (the substitute's pair did not
     * happen). Per teacher: when one subgroup of a split is re-decided, the other subgroup's cover still happened.
     */
    public Set<Cover> undoneCovers() {
        Set<Cover> undone = new HashSet<>();
        for (Change change : changes) {
            Change source = sourceOf(change);
            if (source != null && change.getKind() != ChangeKind.ROOM_CHANGE
                    && takingOver(source).contains(change.getOrigTeacherId())) {
                undone.add(new Cover(source.getId(), change.getOrigTeacherId()));
            }
            Change joinedSource = joinedSourceOf(change);
            UUID joinedTeacher = joinedTeacherOf(change);
            if (joinedSource != null && joinedTeacher != null && takingOver(joinedSource).contains(joinedTeacher)) {
                undone.add(new Cover(joinedSource.getId(), joinedTeacher));
            }
        }
        for (Lesson lesson : takenByBlocks) {
            Change source = sourceOf(lesson);
            if (source != null && takingOver(source).contains(lesson.getTeacherId())) {
                undone.add(new Cover(source.getId(), lesson.getTeacherId()));
            }
        }
        return undone;
    }

    private Change parentOf(UUID lessonId) {
        UUID creator = lessonId == null ? null : creatorOfLesson.get(lessonId);
        return creator == null ? null : byId.get(creator);
    }
}
