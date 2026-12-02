package ua.vtc.rozklad.core.substitution.internal.options;

import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.format.DateTimeFormatter;
import java.util.Collection;
import java.util.Comparator;
import java.util.EnumSet;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.TreeSet;
import java.util.UUID;
import java.util.stream.Collectors;
import java.util.stream.IntStream;
import java.util.stream.Stream;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import ua.vtc.rozklad.contracts.ChangeKind;
import ua.vtc.rozklad.contracts.ChangeStatus;
import ua.vtc.rozklad.core.catalog.Discipline;
import ua.vtc.rozklad.core.catalog.DisciplineRef;
import ua.vtc.rozklad.core.catalog.StudentGroup;
import ua.vtc.rozklad.core.catalog.Teacher;
import ua.vtc.rozklad.core.catalog.TeacherRef;
import ua.vtc.rozklad.core.catalog.TeacherRepository;
import ua.vtc.rozklad.core.load.LoadItemRepository;
import ua.vtc.rozklad.core.load.LoadTeaching;
import ua.vtc.rozklad.core.shared.error.NotFoundException;
import ua.vtc.rozklad.core.shared.text.UkrainianText;
import ua.vtc.rozklad.core.substitution.Absence;
import ua.vtc.rozklad.core.substitution.AbsenceRepository;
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
 * {@code GET /api/admin/lessons/{id}/teacher-availability?q=}: every active teacher with his state
 * at the lesson's pair, for the manual «Інший викладач…» path (never recommended, DOMAIN §7). Not
 * ranked, but grouped by the teacher's relation to the lesson from the load of its semester: the
 * group's own teachers first, then teachers of the lesson's discipline elsewhere, then the rest;
 * inside each, free teachers first, then alphabetical. A fixed number of queries.
 */
@Service
@Transactional(readOnly = true)
public class TeacherAvailability {

    private static final Set<ChangeStatus> OPEN = EnumSet.of(ChangeStatus.DRAFT, ChangeStatus.PENDING_CONFIRMATION,
            ChangeStatus.CONFIRMED);
    private static final DateTimeFormatter TIME = DateTimeFormatter.ofPattern("HH:mm");

    private final LessonRepository lessons;
    private final LoadItemRepository loadItems;
    private final TeacherRepository teachers;
    private final ChangeRepository changes;
    private final AbsenceRepository absences;
    private final TeacherPreferenceRepository preferences;
    private final OptionsDeclines declines;
    private final CatalogLookup catalog;
    private final Clock clock;

    public TeacherAvailability(LessonRepository lessons, LoadItemRepository loadItems, TeacherRepository teachers,
                               ChangeRepository changes, AbsenceRepository absences,
                               TeacherPreferenceRepository preferences, OptionsDeclines declines,
                               CatalogLookup catalog, Clock clock) {
        this.lessons = lessons;
        this.loadItems = loadItems;
        this.teachers = teachers;
        this.changes = changes;
        this.absences = absences;
        this.preferences = preferences;
        this.declines = declines;
        this.catalog = catalog;
        this.clock = clock;
    }

    public enum Status {
        FREE,
        BUSY,
        ABSENT,
        UNAVAILABLE,
        DECLINED
    }

    /** The teacher's relation to the lesson, from the load of the lesson's semester (the list's order). */
    public enum Relation {
        /**
         * Teaches the lesson's group: any of its load items for a whole-group lesson; for a subgroup-k
         * lesson, an unsplit item or the subgroup k of a split one.
         */
        GROUP,
        /** Not GROUP, but teaches the lesson's discipline (to another group or another subgroup). */
        SAME_DISCIPLINE,
        OTHER
    }

    /**
     * Why a FREE {@link Relation#GROUP} teacher is never among the ranked options (DOMAIN §7, H2), read
     * from the load alone. {@code null} does not promise an option: hours (H3) are not checked here.
     */
    public enum NotOfferedReason {
        /** The only discipline he teaches the group (cohort) is the lesson's own. */
        ONLY_THIS_DISCIPLINE,
        /** A whole-group lesson; his other disciplines of the group are split into subgroups. */
        SUBGROUPS_ONLY,
        /** A subgroup lesson; his other disciplines of the group are taught to the whole group. */
        WHOLE_GROUP_ONLY
    }

    /**
     * {@code detail}: «3 пара, 4КІ2» for BUSY, «14:05» for DECLINED, the teacher's other pairs that day
     * for FREE («Цього дня пар немає», «Сьогодні має 2-гу пару», «Цього дня має 2, 4 і 8 пари», see
     * {@link TeacherDayText}), otherwise {@code null};
     * {@code groupDisciplines}: what a GROUP teacher teaches the group (cohort), by short name, else empty;
     * {@code notOfferedReason}: only for a FREE GROUP teacher, see {@link NotOfferedReason};
     * {@code cohortDisciplineIds}: those of {@code groupDisciplines}, other than the lesson's own, that keep
     * the cohort rule H2 for this lesson (a whole-group lesson: unsplit; a subgroup lesson: split), in the
     * same order; the manual dialog defaults only to one of them.
     */
    public record Item(TeacherRef teacher, Status status, String detail, Relation relation,
                       List<DisciplineRef> groupDisciplines, NotOfferedReason notOfferedReason,
                       List<UUID> cohortDisciplineIds) {
    }

    public List<Item> of(UUID lessonId, String query) {
        Lesson lesson = lessons.findById(lessonId).orElseThrow(() -> NotFoundException.of("Заняття", lessonId));
        int pair = lesson.getPairNumber();
        List<Lesson> day = lessons.findAllByDateAndStatus(lesson.getDate(), LessonStatus.SCHEDULED).stream()
                .filter(other -> other.getTeacherId() != null)
                .toList();
        List<Lesson> atPair = day.stream().filter(other -> other.getPairNumber() == pair).toList();
        List<Change> open = changes.findAllByDateAndStatusIn(lesson.getDate(), OPEN);
        Set<UUID> freed = new HashSet<>();
        open.stream().filter(change -> change.getKind() != ChangeKind.ROOM_CHANGE)
                .flatMap(change -> Stream.of(change.getOriginalLessonId(), change.getSwapLessonId()))
                .filter(Objects::nonNull)
                .forEach(freed::add);
        Map<UUID, UUID> busyIn = new HashMap<>();
        atPair.stream().filter(other -> !freed.contains(other.getId()) && !other.getId().equals(lesson.getId()))
                .forEach(other -> busyIn.putIfAbsent(other.getTeacherId(), other.getGroupId()));
        open.stream().filter(change -> change.getNewTeacherId() != null && change.coversPair(pair))
                .forEach(change -> busyIn.putIfAbsent(change.getNewTeacherId(), change.getGroupId()));
        Set<UUID> absent = new HashSet<>();
        absences.findActiveOverlapping(lesson.getDate(), lesson.getDate(), null).stream()
                .filter(absence -> absence.covers(lesson.getDate(), pair))
                .map(Absence::getTeacherId)
                .forEach(absent::add);
        Set<UUID> unavailable = new HashSet<>();
        preferences.findAllBySemesterIdAndWeekdayAndPairNumber(lesson.getSemesterId(),
                        lesson.getDate().getDayOfWeek().getValue(), pair).stream()
                .filter(preference -> preference.getKind() == PreferenceKind.UNAVAILABLE)
                .map(TeacherPreference::getTeacherId)
                .forEach(unavailable::add);
        Map<UUID, Instant> declined = new HashMap<>();
        declines.forLesson(lesson.getId()).forEach(decline -> declined.merge(decline.teacherId(), decline.at(),
                (first, second) -> first.isAfter(second) ? first : second));
        Map<UUID, Set<Integer>> dayPairs = dayPairs(day, open, freed);
        LocalDate today = LocalDate.now(clock);
        Map<UUID, StudentGroup> groups = catalog.groups(busyIn.values());
        Relations relations = relations(lesson);

        String needle = normalize(query);
        Comparator<String> alphabetical = UkrainianText.collator();
        return teachers.findAllByActiveTrueOrderByShortName().stream()
                .filter(teacher -> !teacher.getId().equals(lesson.getTeacherId()))
                .filter(teacher -> needle.isEmpty() || matches(teacher, needle))
                .map(teacher -> {
                    UUID id = teacher.getId();
                    TeacherRef ref = TeacherRef.of(teacher);
                    if (absent.contains(id)) {
                        return relations.item(ref, Status.ABSENT, null);
                    }
                    if (declined.containsKey(id)) {
                        return relations.item(ref, Status.DECLINED,
                                TIME.format(declined.get(id).atZone(clock.getZone())));
                    }
                    if (busyIn.containsKey(id)) {
                        StudentGroup group = groups.get(busyIn.get(id));
                        return relations.item(ref, Status.BUSY,
                                pair + " пара, " + (group == null ? "?" : group.getCode()));
                    }
                    if (unavailable.contains(id)) {
                        return relations.item(ref, Status.UNAVAILABLE, null);
                    }
                    List<Integer> own = dayPairs.getOrDefault(id, Set.of()).stream()
                            .filter(other -> other != pair).toList();
                    return relations.item(ref, Status.FREE, TeacherDayText.pairs(own, lesson.getDate(), today));
                })
                .sorted(Comparator.comparing(Item::relation)
                        .thenComparing(item -> item.status() != Status.FREE)
                        .thenComparing(item -> item.teacher().shortName(), alphabetical))
                .toList();
    }

    /**
     * Pairs every teacher has that day, read from the rows above (no query): kept lessons and open
     * assignments, without lessons an open change takes away.
     */
    private static Map<UUID, Set<Integer>> dayPairs(List<Lesson> day, List<Change> open, Set<UUID> freed) {
        Map<UUID, Set<Integer>> pairs = new HashMap<>();
        day.stream().filter(other -> !freed.contains(other.getId()))
                .forEach(other -> pairs.computeIfAbsent(other.getTeacherId(), id -> new TreeSet<>())
                        .add(other.getPairNumber()));
        open.stream().filter(change -> change.getNewTeacherId() != null)
                .forEach(change -> IntStream.rangeClosed(change.getPairFrom(), change.getPairTo())
                        .forEach(other -> pairs.computeIfAbsent(change.getNewTeacherId(), id -> new TreeSet<>())
                                .add(other)));
        return pairs;
    }

    /**
     * Who teaches what (one load query, one discipline query): per teacher the disciplines he teaches
     * the lesson's cohort, whether one of them could be ranked (H2: the same cohort rule, another
     * discipline) and whether he teaches the lesson's discipline anywhere.
     */
    private Relations relations(Lesson lesson) {
        int cohort = lesson.getSubgroupNumber();
        UUID discipline = lesson.getDisciplineId();
        Map<UUID, Set<UUID>> taught = new HashMap<>();
        Map<UUID, Set<UUID>> offerable = new HashMap<>();
        Set<UUID> sameDiscipline = new HashSet<>();
        for (LoadTeaching row : loadItems.findTeachingOfGroupOrDiscipline(lesson.getSemesterId(),
                lesson.getGroupId(), discipline)) {
            if (row.disciplineId().equals(discipline)) {
                sameDiscipline.add(row.teacherId());
            }
            boolean ofCohort = cohort == 0 || row.subgroupNumber() == 0 || row.subgroupNumber() == cohort;
            if (!row.groupId().equals(lesson.getGroupId()) || !ofCohort) {
                continue;
            }
            taught.computeIfAbsent(row.teacherId(), teacher -> new HashSet<>()).add(row.disciplineId());
            boolean rankable = cohort == 0 ? !row.splitSubgroups() : row.splitSubgroups();
            if (rankable && !row.disciplineId().equals(discipline)) {
                offerable.computeIfAbsent(row.teacherId(), teacher -> new HashSet<>()).add(row.disciplineId());
            }
        }
        Map<UUID, Discipline> disciplines = catalog.disciplines(taught.values().stream()
                .flatMap(Collection::stream).collect(Collectors.toSet()));
        return new Relations(cohort, discipline, taught, offerable, sameDiscipline, disciplines);
    }

    private record Relations(int cohort, UUID discipline, Map<UUID, Set<UUID>> taught, Map<UUID, Set<UUID>> offerable,
                             Set<UUID> sameDiscipline, Map<UUID, Discipline> disciplines) {

        Item item(TeacherRef teacher, Status status, String detail) {
            Set<UUID> ofGroup = taught.get(teacher.id());
            if (ofGroup == null) {
                Relation relation = sameDiscipline.contains(teacher.id()) ? Relation.SAME_DISCIPLINE : Relation.OTHER;
                return new Item(teacher, status, detail, relation, List.of(), null, List.of());
            }
            List<DisciplineRef> refs = ofGroup.stream().map(disciplines::get).filter(Objects::nonNull)
                    .map(DisciplineRef::of)
                    .sorted(Comparator.comparing(DisciplineRef::shortName, UkrainianText.collator()))
                    .toList();
            Set<UUID> fits = offerable.getOrDefault(teacher.id(), Set.of());
            return new Item(teacher, status, detail, Relation.GROUP, refs,
                    status == Status.FREE ? notOffered(fits, ofGroup) : null,
                    refs.stream().map(DisciplineRef::id).filter(fits::contains).toList());
        }

        private NotOfferedReason notOffered(Set<UUID> fits, Set<UUID> ofGroup) {
            if (!fits.isEmpty()) {
                return null;
            }
            if (ofGroup.stream().allMatch(discipline::equals)) {
                return NotOfferedReason.ONLY_THIS_DISCIPLINE;
            }
            return cohort == 0 ? NotOfferedReason.SUBGROUPS_ONLY : NotOfferedReason.WHOLE_GROUP_ONLY;
        }
    }

    private static boolean matches(Teacher teacher, String needle) {
        return Stream.of(teacher.getShortName(), teacher.getDisplayName(), teacher.getLastName())
                .filter(Objects::nonNull)
                .anyMatch(name -> normalize(name).contains(needle));
    }

    private static String normalize(String text) {
        return text == null ? "" : text.strip().toLowerCase(Locale.forLanguageTag("uk")).replace('’', '\'')
                .replace('ʼ', '\'');
    }
}
