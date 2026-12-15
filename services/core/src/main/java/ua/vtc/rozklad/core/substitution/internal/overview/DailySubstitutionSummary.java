package ua.vtc.rozklad.core.substitution.internal.overview;

import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.EnumSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;
import java.util.stream.IntStream;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import ua.vtc.rozklad.contracts.ChangeStatus;
import ua.vtc.rozklad.core.catalog.StudentGroup;
import ua.vtc.rozklad.core.catalog.Teacher;
import ua.vtc.rozklad.core.substitution.Absence;
import ua.vtc.rozklad.core.substitution.AbsenceRepository;
import ua.vtc.rozklad.core.substitution.Change;
import ua.vtc.rozklad.core.substitution.ChangeRepository;
import ua.vtc.rozklad.core.substitution.SubstitutionDaySummary;
import ua.vtc.rozklad.core.substitution.SubstitutionOverview;
import ua.vtc.rozklad.core.substitution.internal.absence.LessonDecisions;
import ua.vtc.rozklad.core.substitution.internal.effect.AbsentSubstitutes;
import ua.vtc.rozklad.core.substitution.internal.support.CatalogLookup;
import ua.vtc.rozklad.core.timetable.Lesson;
import ua.vtc.rozklad.core.timetable.LessonRepository;
import ua.vtc.rozklad.core.timetable.LessonStatus;

/** Substitution figures of a date for the dashboard (implementation of {@link SubstitutionOverview}). */
@Service
@Transactional(readOnly = true)
class DailySubstitutionSummary implements SubstitutionOverview {

    private static final Set<ChangeStatus> OPEN = EnumSet.of(ChangeStatus.DRAFT, ChangeStatus.PENDING_CONFIRMATION,
            ChangeStatus.CONFIRMED);

    private final AbsenceRepository absences;
    private final LessonRepository lessons;
    private final ChangeRepository changes;
    private final LessonDecisions decisions;
    private final CatalogLookup catalog;
    private final Clock clock;

    DailySubstitutionSummary(AbsenceRepository absences, LessonRepository lessons, ChangeRepository changes,
                             LessonDecisions decisions, CatalogLookup catalog, Clock clock) {
        this.absences = absences;
        this.lessons = lessons;
        this.changes = changes;
        this.decisions = decisions;
        this.catalog = catalog;
        this.clock = clock;
    }

    @Override
    public SubstitutionDaySummary summarize(LocalDate date) {
        List<Absence> active = absences.findActiveOverlapping(date, date, null);
        Map<UUID, List<Absence>> absencesByTeacher = active.stream()
                .collect(Collectors.groupingBy(Absence::getTeacherId));
        List<Lesson> affected = lessons.findAllByDateAndStatus(date, LessonStatus.SCHEDULED).stream()
                .filter(lesson -> lesson.getTeacherId() != null)
                .filter(lesson -> absencesByTeacher.getOrDefault(lesson.getTeacherId(), List.of()).stream()
                        .anyMatch(absence -> absence.covers(date, lesson.getPairNumber())))
                .toList();
        Map<UUID, Change> decided = decisions.of(affected);
        int uncovered = (int) affected.stream()
                .filter(lesson -> LessonDecisions.needsDecision(decided.get(lesson.getId())))
                .count();
        int undecided = (int) affected.stream().filter(lesson -> !decided.containsKey(lesson.getId())).count();

        List<Change> dayChanges = changes.findAllByDateOrderByCreatedAt(date);
        Instant now = clock.instant();
        List<Change> unresolvedDeclined = dayChanges.stream()
                .filter(change -> change.getStatus() == ChangeStatus.DECLINED)
                .filter(change -> dayChanges.stream().noneMatch(other -> replaces(other, change)))
                .toList();
        return new SubstitutionDaySummary(
                date,
                active.size(),
                uncovered,
                undecided,
                count(dayChanges, ChangeStatus.PENDING_CONFIRMATION),
                count(dayChanges, ChangeStatus.CONFIRMED),
                unresolvedDeclined.size(),
                (int) dayChanges.stream()
                        .filter(change -> change.getStatus() == ChangeStatus.PENDING_CONFIRMATION)
                        .filter(change -> change.getConfirmDeadline() != null
                                && change.getConfirmDeadline().isBefore(now))
                        .count(),
                declinedDetails(unresolvedDeclined),
                absentSubstitutes(date, dayChanges, absencesByTeacher));
    }

    /** Open changes whose substitute is absent at one of their pairs (DOMAIN §7). */
    private List<SubstitutionDaySummary.AbsentSubstitute> absentSubstitutes(LocalDate date, List<Change> dayChanges,
                                                                          Map<UUID, List<Absence>> absencesByTeacher) {
        List<SubstitutionDaySummary.AbsentSubstitute> found = new ArrayList<>();
        for (Change change : dayChanges) {
            if (!OPEN.contains(change.getStatus())) {
                continue;
            }
            // a split into subgroups has two substitutes: either may be absent
            for (UUID substitute : AbsentSubstitutes.substitutesOf(change)) {
                List<Absence> ofSubstitute = absencesByTeacher.getOrDefault(substitute, List.of());
                IntStream.rangeClosed(change.getPairFrom(), change.getPairTo())
                        .filter(pair -> ofSubstitute.stream().anyMatch(absence -> absence.covers(date, pair)))
                        .findFirst()
                        .ifPresent(pair -> found.add(new SubstitutionDaySummary.AbsentSubstitute(change.getId(),
                                catalog.group(change.getGroupId()).getCode(), pair,
                                catalog.teacher(substitute).getShortName())));
            }
        }
        return found;
    }

    /**
     * Another live decision about the same lesson, of any age (as in {@code LessonDecisions}: an older
     * change asked again after a newer one was declined is the lesson's decision), or a later one about
     * the same slot for changes without a lesson.
     */
    private static boolean replaces(Change other, Change declined) {
        if (other.getId().equals(declined.getId()) || other.getStatus() == ChangeStatus.CANCELLED
                || other.getStatus() == ChangeStatus.DECLINED) {
            return false;
        }
        if (declined.getOriginalLessonId() != null) {
            return declined.getOriginalLessonId().equals(other.getOriginalLessonId());
        }
        return !other.getCreatedAt().isBefore(declined.getCreatedAt())
                && other.getGroupId().equals(declined.getGroupId()) && other.getPairFrom() == declined.getPairFrom()
                && other.getSubgroupNumber() == declined.getSubgroupNumber();
    }

    private List<SubstitutionDaySummary.DeclinedChange> declinedDetails(List<Change> declined) {
        Map<UUID, StudentGroup> groups = catalog.groups(declined.stream().map(Change::getGroupId).toList());
        Map<UUID, Teacher> teachers = catalog.teachers(declined.stream().map(Change::getNewTeacherId)
                .filter(Objects::nonNull).toList());
        return declined.stream().map(change -> new SubstitutionDaySummary.DeclinedChange(change.getId(),
                groups.get(change.getGroupId()).getCode(), change.getPairFrom(), change.getPairTo(),
                change.getNewTeacherId() == null ? null : teachers.get(change.getNewTeacherId()).getShortName()))
                .toList();
    }

    private static int count(List<Change> changes, ChangeStatus status) {
        return (int) changes.stream().filter(change -> change.getStatus() == status).count();
    }
}
