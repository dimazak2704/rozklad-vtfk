package ua.vtc.rozklad.core.order.internal.draft;

import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.TreeSet;
import java.util.UUID;
import java.util.function.Function;
import java.util.stream.Collectors;
import java.util.stream.IntStream;
import java.util.stream.Stream;
import org.springframework.stereotype.Component;
import ua.vtc.rozklad.contracts.ChangeKind;
import ua.vtc.rozklad.core.catalog.Discipline;
import ua.vtc.rozklad.core.catalog.DisciplineRepository;
import ua.vtc.rozklad.core.catalog.Room;
import ua.vtc.rozklad.core.catalog.RoomRepository;
import ua.vtc.rozklad.core.catalog.StudentGroup;
import ua.vtc.rozklad.core.catalog.StudentGroupRepository;
import ua.vtc.rozklad.core.catalog.Teacher;
import ua.vtc.rozklad.core.catalog.TeacherRepository;
import ua.vtc.rozklad.core.substitution.Change;
import ua.vtc.rozklad.core.timetable.Lesson;
import ua.vtc.rozklad.core.timetable.LessonRepository;

/**
 * Resolves the texts of confirmed changes for the order: disciplines by short name («СТП»),
 * teachers by display name («Кренцін», «Крисак Л.»), rooms by name; finds the pair a swapped
 * lesson leaves and the pairs that stay «За розкладом» around a block. A pair joined from both subgroups prints
 * both subgroups on its left side («Ін.мова | Крисак Л./Харченко О.»).
 */
@Component
public class ChangeRows {

    private final StudentGroupRepository groups;
    private final TeacherRepository teachers;
    private final DisciplineRepository disciplines;
    private final RoomRepository rooms;
    private final LessonRepository lessons;

    public ChangeRows(StudentGroupRepository groups, TeacherRepository teachers, DisciplineRepository disciplines,
                      RoomRepository rooms, LessonRepository lessons) {
        this.groups = groups;
        this.teachers = teachers;
        this.disciplines = disciplines;
        this.rooms = rooms;
        this.lessons = lessons;
    }

    /** Rows of the changes of one date in the order the changes were made (the composer sorts them for print). */
    public List<ChangeRow> of(List<Change> changes) {
        if (changes.isEmpty()) {
            return List.of();
        }
        Map<UUID, StudentGroup> groupsById = byId(groups.findAllById(ids(changes.stream().map(Change::getGroupId))),
                StudentGroup::getId);
        // the second lesson of a swap, merge or join; for a join also its original (which subgroup prints first)
        Map<UUID, Lesson> swapped = byId(lessons.findAllById(ids(changes.stream()
                .flatMap(change -> Stream.of(change.getSwapLessonId(),
                        change.joinsSubgroups() ? change.getOriginalLessonId() : null)))), Lesson::getId);
        Map<UUID, Teacher> teachersById = byId(teachers.findAllById(ids(Stream.concat(changes.stream()
                .flatMap(change -> Stream.of(change.getOrigTeacherId(), change.getNewTeacherId(),
                        change.getSecondTeacherId())), swapped.values().stream().map(Lesson::getTeacherId)))),
                Teacher::getId);
        Map<UUID, Discipline> disciplinesById = byId(disciplines.findAllById(ids(Stream.concat(changes.stream()
                .flatMap(change -> Stream.of(change.getOrigDisciplineId(), change.getNewDisciplineId())),
                swapped.values().stream().map(Lesson::getDisciplineId)))), Discipline::getId);
        Map<UUID, Room> roomsById = byId(rooms.findAllById(ids(Stream.concat(changes.stream()
                        .flatMap(change -> Stream.of(change.getOrigRoomId(), change.getNewRoomId(),
                                change.getSecondRoomId())),
                swapped.values().stream().map(Lesson::getRoomId)))), Room::getId);

        List<ChangeRow> rows = new ArrayList<>(changes.size());
        List<Change> chronological = changes.stream()
                .sorted(Comparator.comparing(Change::getCreatedAt).thenComparing(Change::getId)).toList();
        for (Change change : chronological) {
            StudentGroup group = Objects.requireNonNull(groupsById.get(change.getGroupId()), "group");
            Lesson moved = change.getSwapLessonId() == null || change.joinsSubgroups() ? null
                    : swapped.get(change.getSwapLessonId());
            UUID roomId = roomOf(change, moved);
            String fromDiscipline = shortName(disciplinesById.get(change.getOrigDisciplineId()));
            String fromTeacher = displayName(teachersById.get(change.getOrigTeacherId()));
            Lesson joined = change.joinsSubgroups() ? swapped.get(change.getJoinLessonId()) : null;
            if (joined != null) {
                // обидві підгрупи на одному рядку, як у наказі: «Ін.мова | Крисак Л./Харченко О.»
                Lesson original = swapped.get(change.getOriginalLessonId());
                boolean joinedFirst = original != null && joined.getSubgroupNumber() < original.getSubgroupNumber();
                String joinedDiscipline = shortName(disciplinesById.get(joined.getDisciplineId()));
                String joinedTeacher = displayName(teachersById.get(joined.getTeacherId()));
                fromDiscipline = joinedFirst ? joinedText(joinedDiscipline, fromDiscipline)
                        : joinedText(fromDiscipline, joinedDiscipline);
                fromTeacher = joinedFirst ? joinedText(joinedTeacher, fromTeacher) : joinedText(fromTeacher, joinedTeacher);
            }
            rows.add(new ChangeRow(
                    change.getId(),
                    change.getKind(),
                    group.getCode(),
                    group.getCourse(),
                    change.getSubgroupNumber(),
                    change.getPairFrom(),
                    change.getPairTo(),
                    fromDiscipline,
                    fromTeacher,
                    change.printedReason(),
                    shortName(disciplinesById.get(change.getNewDisciplineId())),
                    bySubgroup(change, displayName(teachersById.get(change.getNewTeacherId())),
                            displayName(teachersById.get(change.getSecondTeacherId()))),
                    bySubgroup(change, roomId == null ? null : roomsById.get(roomId).getName(),
                            change.getSecondRoomId() == null ? null : roomsById.get(change.getSecondRoomId()).getName()),
                    moved == null ? null : moved.getPairNumber(),
                    change.getKind() == ChangeKind.BLOCK ? pairsAsScheduled(change, changes) : List.of()));
        }
        return rows;
    }

    /**
     * A pair split into subgroups prints both on one row, as the college does: «Гарболінська/Прокопчук»,
     * «11/12» (a subgroup without a room leaves its side empty: «11/»; one room for both prints once, like merged
     * subgroup rows). Other changes print the first value.
     */
    static String bySubgroup(Change change, String first, String second) {
        if (!change.splitsSubgroups()) {
            return first;
        }
        if (first == null && second == null) {
            return null;
        }
        if (Objects.equals(first, second)) {
            return first;
        }
        return (first == null ? "" : first) + "/" + (second == null ? "" : second);
    }

    /**
     * Values of both subgroups of a pair joined into one whole-group pair: «Ін.мова» when they are the same,
     * «Крисак Л./Харченко О.» otherwise (a missing side is left out).
     */
    static String joinedText(String first, String second) {
        List<String> values = Stream.of(first, second).filter(Objects::nonNull).distinct().toList();
        return values.isEmpty() ? null : String.join("/", values);
    }

    /** Room of the resulting lesson: none for a cancel, the partner's room for merged subgroups. */
    private static UUID roomOf(Change change, Lesson moved) {
        if (change.getKind() == ChangeKind.CANCEL) {
            return null;
        }
        if (change.getNewRoomId() != null) {
            return change.getNewRoomId();
        }
        if (change.getKind() == ChangeKind.MERGE_SUBGROUPS && moved != null) {
            return moved.getRoomId();
        }
        return change.getOrigRoomId();
    }

    /** Other SCHEDULED pairs of the group that day that no change of the order touches. */
    private List<Integer> pairsAsScheduled(Change block, List<Change> changes) {
        Set<Integer> touched = new TreeSet<>();
        changes.stream()
                .filter(change -> change.getGroupId().equals(block.getGroupId())
                        && change.getDate().equals(block.getDate()))
                .forEach(change -> IntStream.rangeClosed(change.getPairFrom(), change.getPairTo())
                        .forEach(touched::add));
        changes.stream()
                .filter(change -> change.getSwapLessonId() != null && change.getGroupId().equals(block.getGroupId()))
                .map(Change::getSwapLessonId)
                .flatMap(id -> lessons.findById(id).stream())
                .forEach(lesson -> touched.add(lesson.getPairNumber()));
        LocalDate date = block.getDate();
        return lessons.findAllByGroupIdAndDateBetweenOrderByDateAscPairNumberAsc(block.getGroupId(), date, date)
                .stream()
                .filter(Lesson::isScheduled)
                .map(Lesson::getPairNumber)
                .filter(pair -> !block.coversPair(pair) && !touched.contains(pair))
                .distinct()
                .sorted()
                .toList();
    }

    private static String shortName(Discipline discipline) {
        return discipline == null ? null : discipline.getShortName();
    }

    private static String displayName(Teacher teacher) {
        return teacher == null ? null : teacher.getDisplayName();
    }

    private static List<UUID> ids(Stream<UUID> ids) {
        return ids.filter(Objects::nonNull).distinct().toList();
    }

    private static <T> Map<UUID, T> byId(List<T> entities, Function<T, UUID> id) {
        return entities.stream().collect(Collectors.toMap(id, Function.identity()));
    }
}
