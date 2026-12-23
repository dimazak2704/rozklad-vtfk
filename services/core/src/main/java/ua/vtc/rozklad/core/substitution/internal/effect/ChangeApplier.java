package ua.vtc.rozklad.core.substitution.internal.effect;

import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;
import java.util.stream.Stream;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import ua.vtc.rozklad.contracts.ChangeKind;
import ua.vtc.rozklad.contracts.ChangeStatus;
import ua.vtc.rozklad.core.calendar.StudyCalendar;
import ua.vtc.rozklad.core.catalog.Room;
import ua.vtc.rozklad.core.catalog.StudentGroup;
import ua.vtc.rozklad.core.shared.error.ConflictDto;
import ua.vtc.rozklad.core.shared.error.ConflictException;
import ua.vtc.rozklad.core.shared.error.ConflictKind;
import ua.vtc.rozklad.core.shared.error.NotFoundException;
import ua.vtc.rozklad.core.substitution.AppliedChanges;
import ua.vtc.rozklad.core.substitution.Change;
import ua.vtc.rozklad.core.substitution.ChangePublication;
import ua.vtc.rozklad.core.substitution.ChangeRepository;
import ua.vtc.rozklad.core.substitution.internal.change.ChangeNotifications;
import ua.vtc.rozklad.core.substitution.internal.change.ChangeStatusMachine;
import ua.vtc.rozklad.core.substitution.internal.change.ChangeWorkflow;
import ua.vtc.rozklad.core.substitution.internal.support.CatalogLookup;
import ua.vtc.rozklad.core.substitution.internal.support.ReplacedLessons;
import ua.vtc.rozklad.core.substitution.internal.support.SubstitutionCalendar;
import ua.vtc.rozklad.core.timetable.Lesson;
import ua.vtc.rozklad.core.timetable.LessonRepository;

/**
 * Applies the confirmed changes of a published order to the dated lessons (DOMAIN §7). A finished
 * discipline («Вичит.») also cancels its later lessons of the semester ({@link FinishedDisciplineLessons}). All
 * effects are planned first, then every replaced lesson is cancelled and only then the new lessons
 * are checked and inserted, so two changes may hand pairs over to each other within one slot.
 * Hard slot conflicts and absent substitutes are re-checked in code ({@code conflicts[]}) and slots once
 * more by the deferred database constraints; the soft room warnings (capacity, room type) were accepted
 * when the change was made and do not block publication.
 */
@Service
@Transactional(propagation = Propagation.MANDATORY)
class ChangeApplier implements ChangePublication {

    /** What the dispatcher reads above the list of conflicts. */
    private static final String NOT_PUBLISHED = "Розпорядження не опубліковано: у розкладі є конфлікти.";

    private final ChangeRepository changes;
    private final LessonRepository lessons;
    private final ChangeEffectPlanner planner;
    private final DatedSlotChecker checker;
    private final ChangeWorkflow workflow;
    private final ChangeNotifications notifications;
    private final CatalogLookup catalog;
    private final AbsentSubstitutes absentSubstitutes;
    private final SubstitutionCalendar calendar;
    private final ReplacedLessons replacedLessons;
    private final FinishedDisciplineLessons finishedDisciplines;

    ChangeApplier(ChangeRepository changes, LessonRepository lessons, ChangeEffectPlanner planner,
                  DatedSlotChecker checker, ChangeWorkflow workflow, ChangeNotifications notifications,
                  CatalogLookup catalog, AbsentSubstitutes absentSubstitutes, SubstitutionCalendar calendar,
                  ReplacedLessons replacedLessons, FinishedDisciplineLessons finishedDisciplines) {
        this.changes = changes;
        this.lessons = lessons;
        this.planner = planner;
        this.checker = checker;
        this.workflow = workflow;
        this.notifications = notifications;
        this.catalog = catalog;
        this.absentSubstitutes = absentSubstitutes;
        this.calendar = calendar;
        this.replacedLessons = replacedLessons;
        this.finishedDisciplines = finishedDisciplines;
    }

    @Override
    public AppliedChanges apply(Collection<UUID> changeIds, UUID orderId, String actor) {
        List<Change> toApply = changes.findAllById(changeIds).stream()
                .sorted(Comparator.comparing(Change::getDate).thenComparing(Change::getGroupId)
                        .thenComparingInt(Change::getPairFrom).thenComparing(Change::getCreatedAt))
                .toList();
        if (toApply.size() != Set.copyOf(changeIds).size()) {
            throw NotFoundException.of("Зміну", changeIds);
        }
        for (Change change : toApply) {
            if (change.getStatus() != ChangeStatus.CONFIRMED) {
                throw new ConflictException("Зміна вже не підтверджена (статус «%s»). Оновіть чернетку розпорядження."
                        .formatted(ChangeStatusMachine.label(change.getStatus())));
            }
        }
        requireOneDecisionPerLesson(toApply);
        // блокуємо дні груп у сталому порядку, щоб паралельні публікації не взаємоблокувалися
        toApply.stream()
                .map(change -> new GroupDay(change.getGroupId(), change.getDate()))
                .distinct()
                .sorted(Comparator.comparing(GroupDay::groupId).thenComparing(GroupDay::date))
                .forEach(groupDay -> lessons.lockGroupDay(groupDay.groupId(), groupDay.date()));

        Set<UUID> finishedLater = new HashSet<>();
        List<Planned> plans = toApply.stream().map(change -> {
            ChangeEffect effect = planner.plan(change);
            return new Planned(change, effect, laterLessons(change, effect, finishedLater));
        }).toList();
        Set<UUID> teacherIds = new HashSet<>();
        Set<LocalDate> dates = new HashSet<>();
        for (Planned plan : plans) {
            for (Lesson lesson : plan.effect().cancelled()) {
                if (lesson.isScheduled()) {
                    lesson.cancel();
                }
                teacherIds.add(lesson.getTeacherId());
            }
            // «Вичит.» знімає й наступні пари дисципліни до кінця семестру
            for (Lesson lesson : plan.later()) {
                lesson.cancel();
                teacherIds.add(lesson.getTeacherId());
                dates.add(lesson.getDate());
            }
        }
        List<PlannedLesson> created = plans.stream().flatMap(plan -> plan.effect().created().stream()).toList();
        // лише жорсткі: замалу аудиторію чи не той тип диспетчер уже прийняв, коли створював зміну (DOMAIN §7)
        List<ConflictDto> conflicts = new ArrayList<>(checker.check(plans.stream().map(Planned::effect).toList(),
                null, false).stream().filter(ConflictDto::isHard).toList());
        // день міг закритися (практика, свято) уже після підтвердження: пара на такий день не ставиться
        conflicts.addAll(onDaysWithoutClasses(plans));
        // замінника могли зареєструвати відсутнім уже після підтвердження (DOMAIN §7)
        conflicts.addAll(absentSubstitutes.conflictsOfOrder(toApply));
        if (!conflicts.isEmpty()) {
            throw new ConflictException(NOT_PUBLISHED, conflicts);
        }
        insertLessons(plans);
        // блок не має одного оригіналу, а «Вичит.» скасовує й пізніші пари: ці заняття записуємо окремо
        plans.stream().filter(plan -> plan.change().getKind() == ChangeKind.BLOCK)
                .forEach(plan -> replacedLessons.record(plan.change().getId(),
                        plan.effect().cancelled().stream().map(Lesson::getId).toList()));
        plans.stream().filter(plan -> !plan.later().isEmpty())
                .forEach(plan -> replacedLessons.record(plan.change().getId(),
                        plan.later().stream().map(Lesson::getId).toList()));
        try {
            lessons.checkSlotConstraintsNow();
        } catch (DataIntegrityViolationException clash) {
            throw new ConflictException(
                    "Розклад щойно змінився паралельно з публікацією. Оновіть чернетку розпорядження і повторіть.");
        }

        for (Change change : toApply) {
            change.setOrderId(orderId);
            workflow.moveTo(change, ChangeStatus.APPLIED, actor, "Застосовано опублікованим розпорядженням");
            teacherIds.add(change.getOrigTeacherId());
            // обидва викладачі пари, поділеної на підгрупи, отримують розпорядження й оновлений розклад
            teacherIds.addAll(change.assignedTeacherIds());
        }
        created.forEach(lesson -> teacherIds.add(lesson.teacherId()));
        changes.flush();
        notifications.pushUpdates(toApply);

        teacherIds.remove(null);
        toApply.forEach(change -> dates.add(change.getDate()));
        return new AppliedChanges(toApply.stream().map(Change::getId).toList(),
                toApply.stream().map(Change::getGroupId).collect(Collectors.toSet()),
                teacherIds, dates);
    }

    /**
     * The later lessons a finished discipline takes off the rest of the semester (DOMAIN §7, «Вичит.»); its
     * original is the one lesson its effect cancels. Other kinds decide about their own date only.
     */
    private List<Lesson> laterLessons(Change change, ChangeEffect effect, Set<UUID> taken) {
        return change.getKind() == ChangeKind.DISCIPLINE_FINISHED
                ? finishedDisciplines.laterLessons(effect.cancelled().getFirst(), taken)
                : List.of();
    }

    /**
     * A lesson has one decision (DOMAIN §7). Creation and repeated confirmation requests enforce it;
     * this is the last line of defence, so an order never both cancels and replaces one pair.
     */
    private void requireOneDecisionPerLesson(List<Change> toApply) {
        Map<UUID, Change> deciders = new HashMap<>();
        List<ConflictDto> conflicts = new ArrayList<>();
        for (Change change : toApply) {
            for (UUID lessonId : Stream.of(change.getOriginalLessonId(), change.getSwapLessonId())
                    .filter(Objects::nonNull).distinct().toList()) {
                Change other = deciders.putIfAbsent(lessonId, change);
                if (other != null) {
                    String teacher = change.getOrigTeacherId() == null ? null
                            : catalog.teacher(change.getOrigTeacherId()).getShortName();
                    conflicts.add(ConflictDto.hard(ConflictKind.GROUP,
                            "%s — підтверджено два рішення. Скасуйте одне з них.".formatted(OrderRowLabel.of(
                                    catalog.group(change.getGroupId()).getCode(), change.getPairFrom(),
                                    change.getDate(), teacher)),
                            List.of(lessonId), change.getDate(), change.getPairFrom()));
                }
            }
        }
        if (!conflicts.isEmpty()) {
            throw new ConflictException(NOT_PUBLISHED, conflicts);
        }
    }

    /**
     * A change that puts a lesson on a day the group has no classes (a practice or holiday added
     * after the change was confirmed). Creation refuses such a change (422 {@code NO_CLASSES});
     * this is the same rule at publication. Changes that only cancel lessons stay allowed: they are
     * how a stray lesson is taken off such a day.
     */
    private List<ConflictDto> onDaysWithoutClasses(List<Planned> plans) {
        List<Planned> creating = plans.stream().filter(plan -> !plan.effect().created().isEmpty()).toList();
        if (creating.isEmpty()) {
            return List.of();
        }
        // календар і групи читаються один раз на все розпорядження, а не на кожну зміну
        StudyCalendar days = calendar.range(
                creating.stream().map(plan -> plan.change().getDate()).min(Comparator.naturalOrder()).orElseThrow(),
                creating.stream().map(plan -> plan.change().getDate()).max(Comparator.naturalOrder()).orElseThrow());
        Map<UUID, StudentGroup> groups = catalog.groups(creating.stream()
                .map(plan -> plan.change().getGroupId()).toList());
        List<ConflictDto> conflicts = new ArrayList<>();
        for (Planned plan : creating) {
            Change change = plan.change();
            StudentGroup group = groups.get(change.getGroupId());
            SubstitutionCalendar.noClassesReason(days, change.getDate(), group).ifPresent(reason -> {
                String message = "%s — у групи цього дня занять немає (%s). Скасуйте зміну або змініть календар."
                        .formatted(OrderRowLabel.of(group.getCode(), change.getPairFrom(), change.getPairTo(),
                                change.getDate(), teachersOf(plan.effect())), reason);
                conflicts.add(ConflictDto.hard(ConflictKind.GROUP, message,
                        Stream.ofNullable(change.getOriginalLessonId()).toList(), change.getDate(),
                        change.getPairFrom()));
            });
        }
        return conflicts;
    }

    /** Who teaches the lessons a change creates («Крисак Л.В./Можаровська І.В.» for a split); {@code null}: nobody. */
    private String teachersOf(ChangeEffect effect) {
        String names = effect.created().stream().map(PlannedLesson::teacherId).filter(Objects::nonNull).distinct()
                .map(id -> catalog.teacher(id).getShortName()).collect(Collectors.joining("/"));
        return names.isEmpty() ? null : names;
    }

    private void insertLessons(List<Planned> plans) {
        Map<UUID, Room> rooms = catalog.rooms(plans.stream()
                .flatMap(plan -> plan.effect().created().stream())
                .map(PlannedLesson::roomId)
                .filter(Objects::nonNull)
                .toList());
        List<Lesson> inserted = new ArrayList<>();
        for (Planned plan : plans) {
            for (PlannedLesson lesson : plan.effect().created()) {
                Room room = lesson.roomId() == null ? null : rooms.get(lesson.roomId());
                // онлайн-заняття не займає аудиторію: індекс унікальності аудиторії його не бачить
                inserted.add(lesson.toLesson(plan.change().getId(),
                        !lesson.online() && (room == null || room.isExclusive())));
            }
        }
        lessons.saveAll(inserted);
    }

    /** {@code later}: lessons after the change's date it cancels too (a finished discipline only). */
    private record Planned(Change change, ChangeEffect effect, List<Lesson> later) {
    }

    private record GroupDay(UUID groupId, LocalDate date) {
    }
}
