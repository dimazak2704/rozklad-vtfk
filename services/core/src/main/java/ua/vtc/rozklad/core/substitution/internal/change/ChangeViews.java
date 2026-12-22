package ua.vtc.rozklad.core.substitution.internal.change;

import java.time.LocalDate;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import java.util.function.Function;
import java.util.stream.Collectors;
import java.util.stream.IntStream;
import java.util.stream.Stream;
import org.springframework.stereotype.Component;
import ua.vtc.rozklad.contracts.ChangeKind;
import ua.vtc.rozklad.contracts.ChangeStatus;
import ua.vtc.rozklad.core.catalog.Discipline;
import ua.vtc.rozklad.core.catalog.Room;
import ua.vtc.rozklad.core.catalog.StudentGroup;
import ua.vtc.rozklad.core.catalog.Teacher;
import ua.vtc.rozklad.core.substitution.Absence;
import ua.vtc.rozklad.core.substitution.AbsenceRepository;
import ua.vtc.rozklad.core.substitution.Change;
import ua.vtc.rozklad.core.substitution.ChangeHistory;
import ua.vtc.rozklad.core.substitution.ChangeHistoryRepository;
import ua.vtc.rozklad.core.substitution.ChangeRepository;
import ua.vtc.rozklad.core.substitution.internal.support.CatalogLookup;
import ua.vtc.rozklad.core.substitution.internal.support.ReplacedLessons;
import ua.vtc.rozklad.core.timetable.Lesson;
import ua.vtc.rozklad.core.timetable.LessonRepository;

/** Maps changes to {@link ChangeDto} with references and history loaded in batches. */
@Component
public class ChangeViews {

    /** Room changes in between keep the substitute; a few steps cover every real chain. */
    private static final int MAX_CHAIN = 5;

    private final CatalogLookup catalog;
    private final ChangeHistoryRepository history;
    private final LessonRepository lessons;
    private final ChangeRepository changeRepository;
    private final AbsenceRepository absences;
    private final ReplacedLessons replacedLessons;

    public ChangeViews(CatalogLookup catalog, ChangeHistoryRepository history, LessonRepository lessons,
                       ChangeRepository changeRepository, AbsenceRepository absences,
                       ReplacedLessons replacedLessons) {
        this.catalog = catalog;
        this.history = history;
        this.lessons = lessons;
        this.changeRepository = changeRepository;
        this.absences = absences;
        this.replacedLessons = replacedLessons;
    }

    public ChangeDto toDto(Change change) {
        return toDtos(List.of(change)).getFirst();
    }

    public List<ChangeDto> toDtos(List<Change> changes) {
        if (changes.isEmpty()) {
            return List.of();
        }
        // the second lesson of a swap, merge or join (a join shows its discipline, teacher and room)
        Map<UUID, Lesson> swapLessons = lessons.findAllById(changes.stream().map(Change::getSwapLessonId)
                        .filter(Objects::nonNull).toList()).stream()
                .collect(Collectors.toMap(Lesson::getId, Function.identity()));
        Map<UUID, Lesson> joined = changes.stream().filter(Change::joinsSubgroups)
                .map(change -> swapLessons.get(change.getJoinLessonId())).filter(Objects::nonNull)
                .collect(Collectors.toMap(Lesson::getId, Function.identity(), (first, second) -> first));
        Map<UUID, StudentGroup> groups = catalog.groups(changes.stream().map(Change::getGroupId).toList());
        Map<UUID, Teacher> teachers = catalog.teachers(Stream.concat(changes.stream()
                .flatMap(change -> Stream.of(change.getOrigTeacherId(), change.getNewTeacherId(),
                        change.getSecondTeacherId())), joined.values().stream().map(Lesson::getTeacherId)).toList());
        Map<UUID, Discipline> disciplines = catalog.disciplines(Stream.concat(changes.stream()
                .flatMap(change -> Stream.of(change.getOrigDisciplineId(), change.getNewDisciplineId())),
                joined.values().stream().map(Lesson::getDisciplineId)).toList());
        Followers followers = followers(changes);
        Map<UUID, Room> rooms = catalog.rooms(Stream.of(changes.stream()
                                .flatMap(change -> Stream.of(change.getOrigRoomId(), change.getNewRoomId(),
                                        change.getSecondRoomId())),
                        joined.values().stream().map(Lesson::getRoomId), followers.rooms().values().stream())
                .flatMap(Function.identity()).toList());
        Map<UUID, List<ChangeDto.HistoryEntry>> historyByChange = history
                .findAllByChangeIdInOrderByAt(changes.stream().map(Change::getId).toList()).stream()
                .collect(Collectors.groupingBy(ChangeHistory::getChangeId, Collectors.mapping(
                        entry -> new ChangeDto.HistoryEntry(entry.getAt(), entry.getActor(), entry.getFromStatus(),
                                entry.getToStatus(), entry.getComment()), Collectors.toList())));
        Set<UUID> withAbsentTeacher = withAbsentTeacher(changes);

        return changes.stream().map(change -> new ChangeDto(
                change.getId(),
                change.getKind(),
                change.getStatus(),
                change.getDate(),
                change.getPairFrom(),
                change.getPairTo(),
                CatalogLookup.ref(groups.get(change.getGroupId())),
                change.getSubgroupNumber(),
                new ChangeDto.Parties(
                        CatalogLookup.ref(disciplines.get(change.getOrigDisciplineId())),
                        CatalogLookup.ref(teachers.get(change.getOrigTeacherId())),
                        CatalogLookup.ref(rooms.get(change.getOrigRoomId()))),
                new ChangeDto.Parties(
                        CatalogLookup.ref(disciplines.get(change.getNewDisciplineId())),
                        CatalogLookup.ref(teachers.get(change.getNewTeacherId())),
                        CatalogLookup.ref(rooms.get(change.getNewRoomId()))),
                change.getReasonCode(),
                change.getReasonText(),
                change.getAbsenceId(),
                change.getConfirmDeadline(),
                change.getRespondedAt(),
                change.getOrderId(),
                historyByChange.getOrDefault(change.getId(), List.of()),
                change.getApprovalMode(),
                change.getOriginalLessonId(),
                change.getSwapLessonId(),
                change.getSwapLessonId() == null || !swapLessons.containsKey(change.getSwapLessonId()) ? null
                        : swapLessons.get(change.getSwapLessonId()).getPairNumber(),
                change.printedReason(),
                change.getResponseComment(),
                change.getRemindedAt(),
                change.getCreatedBy(),
                change.getCreatedAt(),
                change.getVersion(),
                followers.successors().get(change.getId()),
                change.getTeacherAnswer(),
                change.splitsSubgroups() ? new ChangeDto.Parties(
                        CatalogLookup.ref(disciplines.get(change.getNewDisciplineId())),
                        CatalogLookup.ref(teachers.get(change.getSecondTeacherId())),
                        CatalogLookup.ref(rooms.get(change.getSecondRoomId()))) : null,
                change.getJoinLessonId(),
                joinedParties(joined.get(change.getJoinLessonId()), teachers, disciplines, rooms),
                withAbsentTeacher.contains(change.getId()),
                CatalogLookup.ref(rooms.get(followers.rooms().get(change.getId()))))).toList();
    }

    /** Discipline, teacher and room of the other subgroup's lesson a change joins; {@code null} without one. */
    private static ChangeDto.Parties joinedParties(Lesson joined, Map<UUID, Teacher> teachers,
                                                   Map<UUID, Discipline> disciplines, Map<UUID, Room> rooms) {
        return joined == null ? null : new ChangeDto.Parties(CatalogLookup.ref(disciplines.get(joined.getDisciplineId())),
                CatalogLookup.ref(teachers.get(joined.getTeacherId())), CatalogLookup.ref(rooms.get(joined.getRoomId())));
    }

    /**
     * Open changes that assign a teacher who is absent at one of their pairs. The absences are read once for
     * all changes, and not at all when none of them is open.
     */
    private Set<UUID> withAbsentTeacher(List<Change> changes) {
        List<Change> open = changes.stream()
                .filter(change -> change.isOpen() && !change.assignedTeacherIds().isEmpty())
                .toList();
        if (open.isEmpty()) {
            return Set.of();
        }
        LocalDate from = open.stream().map(Change::getDate).min(Comparator.naturalOrder()).orElseThrow();
        LocalDate to = open.stream().map(Change::getDate).max(Comparator.naturalOrder()).orElseThrow();
        List<Absence> active = absences.findActiveOverlapping(from, to, null);
        return open.stream()
                .filter(change -> active.stream().anyMatch(absence -> change.assigns(absence.getTeacherId())
                        && IntStream.rangeClosed(change.getPairFrom(), change.getPairTo())
                        .anyMatch(pair -> absence.covers(change.getDate(), pair))))
                .map(Change::getId)
                .collect(Collectors.toSet());
    }

    /**
     * What published orders did later with the lessons of applied changes. {@code successors}: the change that decided
     * about the lesson (cancelled it, gave it to another teacher, moved it) or the block that took it off.
     * {@code rooms}: the room of the last room change, for a change of several lessons only when all of them went to
     * the same room; a room change keeps the substitute, so the lesson it created is followed further. Read in batches:
     * the statements do not grow with the number of changes.
     */
    private Followers followers(List<Change> changes) {
        Map<UUID, UUID> rootOf = changes.stream().filter(change -> change.getStatus() == ChangeStatus.APPLIED)
                .collect(Collectors.toMap(Change::getId, Change::getId, (first, second) -> first));
        Map<UUID, ChangeDto.Successor> successors = new HashMap<>();
        // кожне заняття, яке створила сама зміна, → його остання аудиторія (без зміни аудиторії — null)
        Map<UUID, Map<UUID, UUID>> roomsOfLessons = new HashMap<>();
        Map<UUID, UUID> firstLessonOf = new HashMap<>();
        Map<UUID, UUID> takenOff = new HashMap<>();
        for (int step = 0; step < MAX_CHAIN && !rootOf.isEmpty(); step++) {
            Map<UUID, UUID> lessonRoot = new HashMap<>();
            for (Lesson created : lessons.findAllByChangeIdIn(rootOf.keySet())) {
                UUID root = rootOf.get(created.getChangeId());
                lessonRoot.put(created.getId(), root);
                if (step == 0) {
                    firstLessonOf.put(created.getId(), created.getId());
                    roomsOfLessons.computeIfAbsent(root, id -> new HashMap<>()).put(created.getId(), null);
                } else {
                    firstLessonOf.put(created.getId(), firstLessonOf.get(created.getChangeId()));
                }
                if (!created.isScheduled()) {
                    takenOff.put(created.getId(), root);
                }
            }
            if (lessonRoot.isEmpty()) {
                break;
            }
            Map<UUID, UUID> next = new HashMap<>();
            changeRepository.findAllByOriginalLessonIdIn(lessonRoot.keySet()).stream()
                    .filter(later -> later.getStatus() == ChangeStatus.APPLIED)
                    .sorted(Comparator.comparing(Change::getCreatedAt, Comparator.nullsLast(Comparator.naturalOrder())))
                    .forEach(later -> {
                        UUID root = lessonRoot.get(later.getOriginalLessonId());
                        takenOff.remove(later.getOriginalLessonId());
                        if (later.getKind() == ChangeKind.ROOM_CHANGE) {
                            next.putIfAbsent(later.getId(), root);
                            UUID firstLesson = firstLessonOf.get(later.getOriginalLessonId());
                            firstLessonOf.put(later.getId(), firstLesson);
                            roomsOfLessons.get(root).put(firstLesson, later.getNewRoomId());
                        } else {
                            successors.putIfAbsent(root, successor(later));
                        }
                    });
            rootOf = next;
        }
        blocksOver(takenOff.keySet()).forEach((lessonId, block) ->
                successors.putIfAbsent(takenOff.get(lessonId), successor(block)));
        Map<UUID, UUID> rooms = new HashMap<>();
        roomsOfLessons.forEach((root, ofLessons) -> {
            Set<UUID> different = new HashSet<>(ofLessons.values());
            if (different.size() == 1) {
                rooms.put(root, different.iterator().next());
            }
        });
        return new Followers(successors, rooms);
    }

    /** Published blocks by the lesson they took off: a block names no original lesson. */
    private Map<UUID, Change> blocksOver(Set<UUID> lessonIds) {
        Map<UUID, UUID> takenBy = replacedLessons.takenBy(lessonIds);
        if (takenBy.isEmpty()) {
            return Map.of();
        }
        Map<UUID, Change> blocks = changeRepository.findAllById(Set.copyOf(takenBy.values())).stream()
                .filter(change -> change.getKind() == ChangeKind.BLOCK && change.getStatus() == ChangeStatus.APPLIED)
                .collect(Collectors.toMap(Change::getId, Function.identity()));
        Map<UUID, Change> byLesson = new HashMap<>();
        takenBy.forEach((lessonId, changeId) -> {
            if (blocks.containsKey(changeId)) {
                byLesson.put(lessonId, blocks.get(changeId));
            }
        });
        return byLesson;
    }

    private static ChangeDto.Successor successor(Change later) {
        return new ChangeDto.Successor(later.getId(), later.getKind(), later.getOrderId());
    }

    /** By the id of the change that was followed; {@code rooms}: room ids. */
    private record Followers(Map<UUID, ChangeDto.Successor> successors, Map<UUID, UUID> rooms) {
    }
}
