package ua.vtc.rozklad.core.substitution.internal.effect;

import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Collection;
import java.util.EnumSet;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;
import java.util.stream.Stream;
import org.springframework.stereotype.Component;
import ua.vtc.rozklad.contracts.ChangeKind;
import ua.vtc.rozklad.contracts.ChangeStatus;
import ua.vtc.rozklad.contracts.RoomType;
import ua.vtc.rozklad.core.catalog.Discipline;
import ua.vtc.rozklad.core.catalog.Room;
import ua.vtc.rozklad.core.catalog.StudentGroup;
import ua.vtc.rozklad.core.catalog.Teacher;
import ua.vtc.rozklad.core.load.LoadItem;
import ua.vtc.rozklad.core.load.LoadItemRepository;
import ua.vtc.rozklad.core.shared.error.ConflictDto;
import ua.vtc.rozklad.core.shared.error.ConflictKind;
import ua.vtc.rozklad.core.shared.text.UkrainianText;
import ua.vtc.rozklad.core.substitution.Change;
import ua.vtc.rozklad.core.substitution.ChangeRepository;
import ua.vtc.rozklad.core.substitution.PreferenceKind;
import ua.vtc.rozklad.core.substitution.TeacherPreference;
import ua.vtc.rozklad.core.substitution.TeacherPreferenceRepository;
import ua.vtc.rozklad.core.substitution.internal.support.CatalogLookup;
import ua.vtc.rozklad.core.timetable.Lesson;
import ua.vtc.rozklad.core.timetable.LessonRepository;
import ua.vtc.rozklad.core.timetable.LessonStatus;

/**
 * Conflicts of lessons a change creates (DOMAIN §5, dated lessons). Hard: the teacher, the cohort
 * or an exclusive room is already busy in the slot, or the teacher marked the slot UNAVAILABLE.
 * Soft (warnings the dispatcher may accept, DOMAIN §7): the room is too small for the group or of
 * another type than the discipline needs. Lessons the change itself replaces are free. With
 * {@code includeOpenChanges} the slots promised by pending or confirmed changes count as busy too
 * (used when a change is created; on publication only real lessons count). Planned lessons are
 * also checked against each other. UNAVAILABLE (DOMAIN H4) concerns a teacher who takes a pair:
 * a teacher who keeps his own pair (room change, the partner of a merge, a finished discipline
 * without a substitute) is not refused because of his own grid. The load items, preferences and
 * catalog entries are read once per call, whatever the number of lessons (order publication).
 */
@Component
public class DatedSlotChecker {

    private static final Set<ChangeStatus> OPEN = EnumSet.of(ChangeStatus.DRAFT, ChangeStatus.PENDING_CONFIRMATION,
            ChangeStatus.CONFIRMED);
    private static final Set<ChangeKind> WITHOUT_ORIGINAL = EnumSet.of(ChangeKind.ADDITIONAL, ChangeKind.BLOCK);

    private final LessonRepository lessons;
    private final ChangeRepository changes;
    private final CatalogLookup catalog;
    private final LoadItemRepository loadItems;
    private final TeacherPreferenceRepository preferences;

    public DatedSlotChecker(LessonRepository lessons, ChangeRepository changes, CatalogLookup catalog,
                            LoadItemRepository loadItems, TeacherPreferenceRepository preferences) {
        this.lessons = lessons;
        this.changes = changes;
        this.catalog = catalog;
        this.loadItems = loadItems;
        this.preferences = preferences;
    }

    /**
     * Conflicts of the lessons the given effects create, with the lessons they cancel counted as
     * free (one change when it is created, all changes of an order on publication: then every message names the
     * order row it is about, {@link OrderRowLabel}).
     */
    public List<ConflictDto> check(List<ChangeEffect> effects, UUID ownChangeId, boolean includeOpenChanges) {
        List<PlannedLesson> planned = effects.stream().flatMap(effect -> effect.created().stream()).toList();
        if (planned.isEmpty()) {
            return List.of();
        }
        Set<UUID> freedLessonIds = effects.stream().flatMap(effect -> effect.cancelledIds().stream())
                .collect(Collectors.toSet());
        Context context = new Context(planned, freedLessonIds, ownChangeId, includeOpenChanges);
        List<ConflictDto> conflicts = new ArrayList<>();
        List<PlannedLesson> accepted = new ArrayList<>();
        for (ChangeEffect effect : effects) {
            for (PlannedLesson lesson : effect.created()) {
                List<Lesson> atSlot = context.lessonsAt(lesson.date(), lesson.pair());
                List<Change> openAtSlot = context.openChangesAt(lesson.date(), lesson.pair());
                List<ConflictDto> found = new ArrayList<>();
                teacherConflicts(lesson, atSlot, openAtSlot, accepted, context, found);
                groupConflicts(lesson, atSlot, openAtSlot, accepted, context, found);
                roomConflicts(lesson, atSlot, openAtSlot, accepted, context, found);
                capacityConflict(lesson, context, found);
                roomTypeConflict(lesson, context, found);
                if (!keepsOwnPair(lesson, effect)) {
                    unavailableConflict(lesson, context, found);
                }
                found.forEach(conflict -> conflicts.add(includeOpenChanges ? conflict
                        : ofOrderRow(conflict, lesson, context)));
                accepted.add(lesson);
            }
        }
        return conflicts.stream().distinct().toList();
    }

    /** The same conflict with the order row in front; a message that starts with the teacher names him once. */
    private static ConflictDto ofOrderRow(ConflictDto conflict, PlannedLesson lesson, Context context) {
        boolean namesTeacher = conflict.kind() == ConflictKind.TEACHER || conflict.kind() == ConflictKind.UNAVAILABLE;
        String teacher = namesTeacher || lesson.teacherId() == null ? null : context.teacherName(lesson.teacherId());
        String message = namesTeacher ? conflict.message()
                : conflict.message().substring(0, 1).toLowerCase(UkrainianText.LOCALE) + conflict.message().substring(1);
        return new ConflictDto(conflict.kind(), conflict.severity(), "%s — %s.".formatted(
                OrderRowLabel.of(context.groupCode(lesson.groupId()) + cohortSuffix(lesson.subgroup()), lesson.pair(),
                        lesson.date(), teacher), message),
                conflict.lessonIds(), conflict.date(), conflict.weekday(), conflict.pair(), conflict.owner());
    }

    /** The teacher taught a lesson this change replaces in the same slot: his own pair, not a cover. */
    private static boolean keepsOwnPair(PlannedLesson lesson, ChangeEffect effect) {
        return lesson.teacherId() != null && effect.cancelled().stream()
                .anyMatch(freed -> lesson.teacherId().equals(freed.getTeacherId())
                        && lesson.date().equals(freed.getDate()) && lesson.pair() == freed.getPairNumber());
    }

    /**
     * Only the room checks of one planned lesson (occupancy with open changes counted, capacity,
     * room type): whether a room is free for the lesson, whoever teaches it. The capacity and
     * room type warnings are SOFT; a caller that wants a room that fits treats any conflict as «no».
     */
    public List<ConflictDto> roomConflicts(PlannedLesson lesson, Set<UUID> freedLessonIds, UUID ownChangeId) {
        Context context = new Context(List.of(lesson), freedLessonIds, ownChangeId, true);
        List<ConflictDto> conflicts = new ArrayList<>();
        roomConflicts(lesson, context.lessonsAt(lesson.date(), lesson.pair()),
                context.openChangesAt(lesson.date(), lesson.pair()), List.of(), context, conflicts);
        capacityConflict(lesson, context, conflicts);
        roomTypeConflict(lesson, context, conflicts);
        return conflicts.stream().distinct().toList();
    }

    private void teacherConflicts(PlannedLesson lesson, List<Lesson> atSlot, List<Change> openAtSlot,
                                  List<PlannedLesson> accepted, Context context, List<ConflictDto> conflicts) {
        if (lesson.teacherId() == null) {
            return;
        }
        String teacher = context.teacherName(lesson.teacherId());
        atSlot.stream()
                .filter(other -> !context.teacherFreed(other))
                .filter(other -> lesson.teacherId().equals(other.getTeacherId()) && !sameStream(lesson, other))
                .forEach(other -> conflicts.add(hard(ConflictKind.TEACHER, lesson,
                        "%s уже має %d пару: група %s (%s)".formatted(teacher, lesson.pair(),
                                context.groupCode(other.getGroupId()), context.disciplineName(other.getDisciplineId())),
                        other.getId())));
        openAtSlot.stream()
                // обидва викладачі пари, поділеної на підгрупи, уже обіцяні
                .filter(change -> change.assigns(lesson.teacherId()))
                .filter(change -> !context.sameStreamAsOriginal(lesson, change))
                .forEach(change -> conflicts.add(hard(ConflictKind.TEACHER, lesson,
                        "%s уже призначений на %d пару в групі %s (зміна ще не опублікована)".formatted(teacher,
                                lesson.pair(), context.groupCode(change.getGroupId())))));
        accepted.stream()
                .filter(other -> sameSlot(lesson, other) && lesson.teacherId().equals(other.teacherId())
                        && !sameStream(lesson, other))
                .forEach(other -> conflicts.add(hard(ConflictKind.TEACHER, lesson,
                        "%s отримує дві пари одночасно (%d пара: групи %s і %s)".formatted(teacher, lesson.pair(),
                                context.groupCode(other.groupId()), context.groupCode(lesson.groupId())))));
    }

    private void groupConflicts(PlannedLesson lesson, List<Lesson> atSlot, List<Change> openAtSlot,
                                List<PlannedLesson> accepted, Context context, List<ConflictDto> conflicts) {
        String group = context.groupCode(lesson.groupId()) + cohortSuffix(lesson.subgroup());
        atSlot.stream()
                .filter(other -> other.getGroupId().equals(lesson.groupId())
                        && PlannedLesson.cohortsOverlap(other.getSubgroupNumber(), lesson.subgroup()))
                .forEach(other -> conflicts.add(hard(ConflictKind.GROUP, lesson,
                        "Група %s уже має %d пару: %s".formatted(group, lesson.pair(),
                                context.disciplineName(other.getDisciplineId())), other.getId())));
        openAtSlot.stream()
                .filter(change -> WITHOUT_ORIGINAL.contains(change.getKind()))
                .filter(change -> change.getGroupId().equals(lesson.groupId())
                        && PlannedLesson.cohortsOverlap(change.getSubgroupNumber(), lesson.subgroup()))
                .forEach(change -> conflicts.add(hard(ConflictKind.GROUP, lesson,
                        "Група %s на %d парі вже має іншу зміну (%s)".formatted(group, lesson.pair(),
                                change.getKind() == ChangeKind.BLOCK ? "блок" : "додаткова пара"))));
        accepted.stream()
                .filter(other -> sameSlot(lesson, other) && other.groupId().equals(lesson.groupId())
                        && PlannedLesson.cohortsOverlap(other.subgroup(), lesson.subgroup()))
                .forEach(other -> conflicts.add(hard(ConflictKind.GROUP, lesson,
                        "Група %s отримує дві пари одночасно (%d пара)".formatted(group, lesson.pair()))));
    }

    private void roomConflicts(PlannedLesson lesson, List<Lesson> atSlot, List<Change> openAtSlot,
                               List<PlannedLesson> accepted, Context context, List<ConflictDto> conflicts) {
        // онлайн-заняття не займає аудиторію і не перетинається з тими, хто в ній сидить (DOMAIN §5)
        if (lesson.roomId() == null || lesson.online()) {
            return;
        }
        Room room = context.room(lesson.roomId());
        List<Lesson> occupants = atSlot.stream()
                .filter(other -> !other.isOnline() && !context.roomFreed(other))
                .filter(other -> lesson.roomId().equals(other.getRoomId()) && !sameStream(lesson, other))
                .toList();
        // зміна, що переносить пару в цю аудиторію, займає її ще до публікації (поділена на підгрупи —
        // кожною підгрупою, яку туди веде)
        List<Change> promised = openAtSlot.stream()
                .flatMap(change -> promisedRooms(change).filter(lesson.roomId()::equals).map(promisedRoom -> change))
                .toList();
        List<PlannedLesson> planned = accepted.stream()
                .filter(other -> !other.online())
                .filter(other -> sameSlot(lesson, other) && lesson.roomId().equals(other.roomId())
                        && !sameStream(lesson, other))
                .toList();
        List<String> groups = Stream.of(
                        occupants.stream().map(Lesson::getGroupId),
                        promised.stream().map(Change::getGroupId),
                        planned.stream().map(PlannedLesson::groupId))
                .flatMap(ids -> ids)
                .map(context::groupCode)
                .toList();
        long users = groups.size();
        if (users >= room.getMaxParallel()) {
            String message = room.getMaxParallel() == 1
                    ? "Аудиторія %s зайнята на %d парі: група %s".formatted(room.getName(), lesson.pair(),
                    String.join(", ", groups))
                    : "В аудиторії %s на %d парі вже %d %s (максимум %d)".formatted(room.getName(), lesson.pair(),
                    users, UkrainianText.plural(users, "група", "групи", "груп"), room.getMaxParallel());
            conflicts.add(ConflictDto.hard(ConflictKind.ROOM, message,
                    occupants.stream().map(Lesson::getId).toList(), lesson.date(), lesson.pair()));
        }
    }

    /**
     * Rooms an open change moves its lessons into: the new room, and for a split into subgroups the room of
     * subgroup 2; the lesson's own room is already held by the lesson itself.
     */
    public static Stream<UUID> promisedRooms(Change change) {
        return Stream.of(change.getNewRoomId(), change.getSecondRoomId())
                .filter(Objects::nonNull)
                .filter(room -> !room.equals(change.getOrigRoomId()));
    }

    private static void capacityConflict(PlannedLesson lesson, Context context, List<ConflictDto> conflicts) {
        if (lesson.roomId() == null || lesson.subgroup() != 0 || lesson.online()) {
            return;
        }
        Room room = context.room(lesson.roomId());
        StudentGroup group = context.group(lesson.groupId());
        if (room.getCapacity() != null && group.getSize() != null && room.getCapacity() < group.getSize()) {
            conflicts.add(soft(ConflictKind.CAPACITY, lesson,
                    "Аудиторія %s розрахована на %d місць, а в групі %s — %d студентів".formatted(room.getName(),
                            room.getCapacity(), group.getCode(), group.getSize())));
        }
    }

    private void roomTypeConflict(PlannedLesson lesson, Context context, List<ConflictDto> conflicts) {
        if (lesson.roomId() == null || lesson.online()) {
            return;
        }
        Room room = context.room(lesson.roomId());
        context.requiredRoomType(lesson)
                .filter(required -> required != room.getType())
                .ifPresent(required -> conflicts.add(soft(ConflictKind.ROOM_TYPE, lesson,
                        "Для дисципліни %s потрібна аудиторія типу «%s», а %s — «%s»".formatted(
                                context.disciplineName(lesson.disciplineId()), roomTypeLabel(required),
                                room.getName(), roomTypeLabel(room.getType())))));
    }

    private void unavailableConflict(PlannedLesson lesson, Context context, List<ConflictDto> conflicts) {
        if (lesson.teacherId() == null) {
            return;
        }
        int weekday = lesson.date().getDayOfWeek().getValue();
        boolean unavailable = context.preferencesOf(lesson).stream()
                .anyMatch(preference -> preference.getWeekday() == weekday
                        && preference.getPairNumber() == lesson.pair()
                        && preference.getKind() == PreferenceKind.UNAVAILABLE);
        if (unavailable) {
            conflicts.add(hard(ConflictKind.UNAVAILABLE, lesson,
                    "%s позначив %d пару (%s) як недоступну".formatted(context.teacherName(lesson.teacherId()),
                            lesson.pair(), UkrainianText.weekday(lesson.date().getDayOfWeek()).toLowerCase(
                                    UkrainianText.LOCALE))));
        }
    }

    public static String roomTypeLabel(RoomType type) {
        return switch (type) {
            case CLASSROOM -> "Навчальна аудиторія";
            case COMPUTER_LAB -> "Комп'ютерний клас";
            case LAB -> "Лабораторія";
            case GYM -> "Спортзал";
            case SPORTS_GROUND -> "Спортмайданчик";
            case OTHER -> "Інше";
        };
    }

    private static String cohortSuffix(int subgroup) {
        return subgroup == 0 ? "" : " (підгрупа " + subgroup + ")";
    }

    private static boolean sameSlot(PlannedLesson lesson, PlannedLesson other) {
        return lesson.date().equals(other.date()) && lesson.pair() == other.pair();
    }

    private static boolean sameStream(PlannedLesson lesson, Lesson other) {
        return lesson.streamId() != null && lesson.streamId().equals(other.getStreamId());
    }

    /** Two planned lessons of one stream (one teacher takes all its groups) share teacher and room. */
    private static boolean sameStream(PlannedLesson lesson, PlannedLesson other) {
        return lesson.streamId() != null && lesson.streamId().equals(other.streamId());
    }

    private static ConflictDto hard(ConflictKind kind, PlannedLesson lesson, String message, UUID... lessonIds) {
        return ConflictDto.hard(kind, message, List.of(lessonIds), lesson.date(), lesson.pair());
    }

    /** A room that does not suit the lesson: a warning, not a refusal (owner's rule for manual edits). */
    private static ConflictDto soft(ConflictKind kind, PlannedLesson lesson, String message) {
        return ConflictDto.soft(kind, message, List.of(), lesson.date(), lesson.pair());
    }

    /** Everything the checks read, loaded once per call. */
    private final class Context {

        private final Set<UUID> freedLessonIds;
        private final UUID ownChangeId;
        private final boolean includeOpenChanges;
        private final Map<LocalDate, List<Lesson>> lessonsByDate = new HashMap<>();
        private final Map<LocalDate, List<Change>> openChangesByDate = new HashMap<>();
        private final Map<UUID, Lesson> originalsOfOpenChanges = new HashMap<>();
        private final Set<UUID> freedByOpenChanges = new HashSet<>();
        private final Set<UUID> withRoomFreedByOpenChanges = new HashSet<>();
        private final Map<UUID, Teacher> teachers = new HashMap<>();
        private final Map<UUID, StudentGroup> groups = new HashMap<>();
        private final Map<UUID, Room> rooms = new HashMap<>();
        private final Map<UUID, Discipline> disciplines = new HashMap<>();
        private final List<PlannedLesson> planned;
        /** Load items of the planned lessons' groups, per semester (read on first use). */
        private final Map<UUID, List<LoadItem>> loadItemsBySemester = new HashMap<>();
        /** Preferences of the planned lessons' teachers, per semester (read on first use). */
        private final Map<UUID, List<TeacherPreference>> preferencesBySemester = new HashMap<>();

        Context(List<PlannedLesson> planned, Set<UUID> freedLessonIds, UUID ownChangeId, boolean includeOpenChanges) {
            this.planned = planned;
            this.freedLessonIds = freedLessonIds;
            this.ownChangeId = ownChangeId;
            this.includeOpenChanges = includeOpenChanges;
            planned.stream().map(PlannedLesson::date).distinct().forEach(this::loadDay);
            rememberCatalog(planned.stream().map(PlannedLesson::teacherId), planned.stream().map(PlannedLesson::groupId),
                    planned.stream().map(PlannedLesson::roomId), planned.stream().map(PlannedLesson::disciplineId));
        }

        private void loadDay(LocalDate date) {
            List<Lesson> day = lessons.findAllByDateAndStatus(date, LessonStatus.SCHEDULED).stream()
                    .filter(lesson -> !freedLessonIds.contains(lesson.getId()))
                    .toList();
            lessonsByDate.put(date, day);
            List<Change> open = includeOpenChanges
                    ? changes.findAllByDateAndStatusIn(date, OPEN).stream()
                    .filter(change -> !change.getId().equals(ownChangeId))
                    .toList()
                    : List.of();
            openChangesByDate.put(date, open);
            // заняття, яке інше відкрите рішення забирає (скасування, заміна, перестановка, блок), не тримає
            // свого викладача: він вільний для нового рішення; група лишається зайнята, аудиторія теж, якщо пару не
            // просто знято
            freedByOpenChanges.addAll(FreedLessons.of(open, day));
            withRoomFreedByOpenChanges.addAll(FreedLessons.withTheirRoom(open));
            lessons.findAllById(open.stream().map(Change::getOriginalLessonId).filter(Objects::nonNull).toList())
                    .forEach(lesson -> originalsOfOpenChanges.put(lesson.getId(), lesson));
            rememberCatalog(day.stream().map(Lesson::getTeacherId), day.stream().map(Lesson::getGroupId),
                    day.stream().map(Lesson::getRoomId), day.stream().map(Lesson::getDisciplineId));
            rememberCatalog(Stream.empty(), open.stream().map(Change::getGroupId), Stream.empty(), Stream.empty());
        }

        private void rememberCatalog(Stream<UUID> teacherIds, Stream<UUID> groupIds, Stream<UUID> roomIds,
                                     Stream<UUID> disciplineIds) {
            teachers.putAll(catalog.teachers(missing(teacherIds, teachers.keySet())));
            groups.putAll(catalog.groups(missing(groupIds, groups.keySet())));
            rooms.putAll(catalog.rooms(missing(roomIds, rooms.keySet())));
            disciplines.putAll(catalog.disciplines(missing(disciplineIds, disciplines.keySet())));
        }

        private static List<UUID> missing(Stream<UUID> ids, Collection<UUID> known) {
            return ids.filter(Objects::nonNull).filter(id -> !known.contains(id)).distinct().toList();
        }

        /** The room type a load item of the lesson's group and discipline requires, if any. */
        Optional<RoomType> requiredRoomType(PlannedLesson lesson) {
            return loadItemsBySemester.computeIfAbsent(lesson.semesterId(), semesterId -> loadItems
                            .findAllBySemesterIdAndGroupIdIn(semesterId, planned.stream()
                                    .filter(other -> semesterId.equals(other.semesterId()))
                                    .map(PlannedLesson::groupId).collect(Collectors.toSet())))
                    .stream()
                    .filter(item -> item.getGroupId().equals(lesson.groupId())
                            && item.getDisciplineId().equals(lesson.disciplineId()))
                    .map(LoadItem::getRequiredRoomType)
                    .filter(Objects::nonNull)
                    .findFirst();
        }

        /** Preferences of the lesson's teacher (all planned lessons' teachers are read in one query). */
        List<TeacherPreference> preferencesOf(PlannedLesson lesson) {
            return preferencesBySemester.computeIfAbsent(lesson.semesterId(), semesterId -> preferences
                            .findAllBySemesterIdAndTeacherIdIn(semesterId, planned.stream()
                                    .filter(other -> semesterId.equals(other.semesterId()))
                                    .map(PlannedLesson::teacherId).filter(Objects::nonNull)
                                    .collect(Collectors.toSet())))
                    .stream()
                    .filter(preference -> preference.getTeacherId().equals(lesson.teacherId()))
                    .toList();
        }

        List<Lesson> lessonsAt(LocalDate date, int pair) {
            return lessonsByDate.get(date).stream().filter(lesson -> lesson.getPairNumber() == pair).toList();
        }

        /** The lesson's teacher is released by another open change (only when open changes count). */
        boolean teacherFreed(Lesson lesson) {
            return freedByOpenChanges.contains(lesson.getId());
        }

        /** Another open change takes the lesson off and puts nothing in its place (only when open changes count). */
        boolean roomFreed(Lesson lesson) {
            return withRoomFreedByOpenChanges.contains(lesson.getId());
        }

        List<Change> openChangesAt(LocalDate date, int pair) {
            return openChangesByDate.get(date).stream().filter(change -> change.coversPair(pair)).toList();
        }

        boolean sameStreamAsOriginal(PlannedLesson lesson, Change change) {
            Lesson original = change.getOriginalLessonId() == null ? null
                    : originalsOfOpenChanges.get(change.getOriginalLessonId());
            return lesson.streamId() != null && original != null && lesson.streamId().equals(original.getStreamId());
        }

        String teacherName(UUID id) {
            Teacher teacher = teachers.get(id);
            return teacher == null ? "Викладач" : teacher.getShortName();
        }

        String groupCode(UUID id) {
            StudentGroup group = groups.get(id);
            return group == null ? "?" : group.getCode();
        }

        String disciplineName(UUID id) {
            Discipline discipline = disciplines.get(id);
            return discipline == null ? "?" : discipline.getShortName();
        }

        StudentGroup group(UUID id) {
            return Objects.requireNonNull(groups.get(id), "group " + id);
        }

        Room room(UUID id) {
            return Objects.requireNonNull(rooms.get(id), "room " + id);
        }
    }
}
