package ua.vtc.rozklad.core.substitution.internal.support;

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
import ua.vtc.rozklad.core.substitution.Change;
import ua.vtc.rozklad.core.timetable.Lesson;
import ua.vtc.rozklad.core.timetable.LessonRepository;

/**
 * Which change created the original lesson of another change, among a set of confirmed and applied
 * changes (one lesson lookup). A later change may decide about a lesson an earlier change created
 * (an amendment cancels or re-assigns a substitute's pair): then the earlier substitution did not
 * happen. Room changes in between keep the substitute and are looked through. A change that joins both
 * subgroups into one whole-group pair also decides about the other subgroup's lesson: its teacher and the change
 * behind that lesson are tracked too ({@link #joinedTeacherOf}, {@link #joinedSourceOf}). Used by the teacher
 * statistics and by the cover burden of the substitute ranking.
 */
public final class ChangeLineage {

    private static final Set<ChangeKind> TAKES_OVER = EnumSet.of(ChangeKind.REPLACE_TEACHER,
            ChangeKind.REPLACE_DISCIPLINE, ChangeKind.DISCIPLINE_FINISHED);

    private final Collection<Change> changes;
    private final Map<UUID, Change> byId;
    private final Map<UUID, UUID> creatorOfLesson;
    private final Map<UUID, UUID> teacherOfLesson;

    private ChangeLineage(Collection<Change> changes, Map<UUID, Change> byId, Map<UUID, UUID> creatorOfLesson,
                          Map<UUID, UUID> teacherOfLesson) {
        this.changes = changes;
        this.byId = byId;
        this.creatorOfLesson = creatorOfLesson;
        this.teacherOfLesson = teacherOfLesson;
    }

    public static ChangeLineage of(Collection<Change> done, LessonRepository lessons) {
        Set<UUID> named = done.stream().flatMap(change -> Stream.of(change.getOriginalLessonId(),
                        change.getJoinLessonId()))
                .filter(Objects::nonNull)
                .collect(Collectors.toSet());
        Map<UUID, UUID> creators = new HashMap<>();
        Map<UUID, UUID> teachers = new HashMap<>();
        if (!named.isEmpty()) {
            for (Lesson lesson : lessons.findAllById(named)) {
                if (lesson.getChangeId() != null) {
                    creators.put(lesson.getId(), lesson.getChangeId());
                }
                if (lesson.getTeacherId() != null) {
                    teachers.put(lesson.getId(), lesson.getTeacherId());
                }
            }
        }
        return new ChangeLineage(done, done.stream().collect(Collectors.toMap(Change::getId, Function.identity())),
                creators, teachers);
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

    /** The nearest earlier change behind this one's lesson, looking through room changes; {@code null} for a timetable lesson. */
    public Change sourceOf(Change change) {
        return lookingThroughRoomChanges(parentOf(change.getOriginalLessonId()));
    }

    /**
     * {@link #sourceOf} for the other subgroup's lesson a change joins into one whole-group pair; {@code null} for
     * a timetable lesson or a change that joins nothing.
     */
    public Change joinedSourceOf(Change change) {
        return change.joinsSubgroups() ? lookingThroughRoomChanges(parentOf(change.getJoinLessonId())) : null;
    }

    /** The teacher of the other subgroup's lesson a change joins (he misses the pair too); else {@code null}. */
    public UUID joinedTeacherOf(Change change) {
        return change.joinsSubgroups() ? teacherOfLesson.get(change.getJoinLessonId()) : null;
    }

    private Change lookingThroughRoomChanges(Change parent) {
        Change source = parent;
        Set<UUID> seen = new HashSet<>();
        while (source != null && source.getKind() == ChangeKind.ROOM_CHANGE && seen.add(source.getId())) {
            Change further = parentOf(source.getOriginalLessonId());
            if (further == null) {
                break;
            }
            source = further;
        }
        return source;
    }

    /**
     * Covers that a later change of the set re-decided (the substitute's pair did not happen). Per teacher: when
     * one subgroup of a split is re-decided, the other subgroup's cover still happened.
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
        return undone;
    }

    private Change parentOf(UUID lessonId) {
        UUID creator = lessonId == null ? null : creatorOfLesson.get(lessonId);
        return creator == null ? null : byId.get(creator);
    }
}
