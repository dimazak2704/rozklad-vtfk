package ua.vtc.rozklad.core.journal.internal;

import java.time.LocalDate;
import java.util.Collection;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.TreeSet;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;
import ua.vtc.rozklad.core.calendar.Semester;
import ua.vtc.rozklad.core.calendar.SemesterRepository;
import ua.vtc.rozklad.core.journal.Gradebook;
import ua.vtc.rozklad.core.journal.GradebookRepository;
import ua.vtc.rozklad.core.shared.error.NotFoundException;

/**
 * Creates the gradebooks of a semester and runs the column sync: for the whole semester on the admin's request, for
 * the changed dates when the schedule changes. The journal of a semester starts with the admin's creation; until
 * then schedule changes of that semester are ignored here.
 */
@Service
public class GradebookService {

    private static final Logger log = LoggerFactory.getLogger(GradebookService.class);

    private final GradebookRepository gradebooks;
    private final SemesterRepository semesters;
    private final JournalLessons lessons;
    private final ColumnSync columnSync;
    private final TransactionTemplate perGroup;

    GradebookService(GradebookRepository gradebooks, SemesterRepository semesters, JournalLessons lessons,
                     ColumnSync columnSync, PlatformTransactionManager transactions) {
        this.gradebooks = gradebooks;
        this.semesters = semesters;
        this.lessons = lessons;
        this.columnSync = columnSync;
        this.perGroup = new TransactionTemplate(transactions);
        this.perGroup.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);
    }

    /**
     * {@code POST /api/admin/journal/semesters/{id}/gradebooks}: a gradebook for every group × discipline with load
     * items or SCHEDULED lessons in the semester, then a full sync of every group that has gradebooks. Idempotent.
     * Each group commits on its own, so a failure leaves the groups before it done and a repeat finishes the rest.
     */
    public GradebookCreation createForSemester(UUID semesterId) {
        Semester semester = semesters.findById(semesterId).orElseThrow(() -> NotFoundException.of("Семестр",
                semesterId));
        Map<UUID, Set<UUID>> disciplinesByGroup = new TreeMap<>();
        for (GroupDiscipline pair : lessons.groupDisciplines(semesterId)) {
            disciplinesByGroup.computeIfAbsent(pair.groupId(), id -> new TreeSet<>()).add(pair.disciplineId());
        }
        gradebooks.findGroupIds(semesterId).forEach(groupId ->
                disciplinesByGroup.computeIfAbsent(groupId, id -> new TreeSet<>()));
        SyncSummary summary = SyncSummary.NONE;
        for (Map.Entry<UUID, Set<UUID>> group : disciplinesByGroup.entrySet()) {
            summary = summary.plus(columnSync.sync(semesterId, group.getKey(), semester.getStartsOn(),
                    semester.getEndsOn(), group.getValue()));
        }
        log.info("Journal of semester {}: {}", semesterId, summary);
        return new GradebookCreation(semesterId, gradebooks.countBySemesterId(semesterId), summary);
    }

    /** {@code POST /api/admin/journal/gradebooks/{id}/sync}: the whole semester of the gradebook's group. */
    public SyncSummary resync(UUID gradebookId) {
        Gradebook gradebook = gradebooks.findById(gradebookId)
                .orElseThrow(() -> NotFoundException.of("Журнал", gradebookId));
        Semester semester = semesters.findById(gradebook.getSemesterId())
                .orElseThrow(() -> NotFoundException.of("Семестр", gradebook.getSemesterId()));
        return columnSync.sync(semester.getId(), gradebook.getGroupId(), semester.getStartsOn(), semester.getEndsOn(),
                Set.of());
    }

    /**
     * Lessons of the groups changed on the dates (a publication, an order, a calendar edit; back-dated orders too):
     * every such group of every semester with gradebooks is synced over {@code [min(dates), max(dates)]} inside the
     * semester. Groups go in id order, so concurrent syncs lock them in one order. Each group commits on its own
     * ({@code REQUIRES_NEW}, even inside the listener's transaction): a publication names every group, and one
     * transaction would hold all their locks, and block the teachers' writes, until the last group is diffed. A
     * failure leaves the groups before it done; the redelivered event finishes the rest (the sync is idempotent).
     */
    public SyncSummary scheduleChanged(Collection<LocalDate> dates, Collection<UUID> groupIds) {
        if (dates.isEmpty() || groupIds.isEmpty()) {
            return SyncSummary.NONE;
        }
        LocalDate from = dates.stream().min(Comparator.naturalOrder()).orElseThrow();
        LocalDate to = dates.stream().max(Comparator.naturalOrder()).orElseThrow();
        List<UUID> semesterIds = gradebooks.findSemesterIds();
        if (semesterIds.isEmpty()) {
            return SyncSummary.NONE;
        }
        List<Semester> touched = semesters.findAllById(semesterIds).stream()
                .filter(semester -> !semester.getStartsOn().isAfter(to) && !semester.getEndsOn().isBefore(from))
                .sorted(Comparator.comparing(Semester::getStartsOn))
                .toList();
        SyncSummary summary = SyncSummary.NONE;
        for (Semester semester : touched) {
            LocalDate start = from.isBefore(semester.getStartsOn()) ? semester.getStartsOn() : from;
            LocalDate end = to.isAfter(semester.getEndsOn()) ? semester.getEndsOn() : to;
            for (UUID groupId : new TreeSet<>(groupIds)) {
                summary = summary.plus(perGroup.execute(status -> columnSync.sync(semester.getId(), groupId, start,
                        end, Set.of())));
            }
        }
        return summary;
    }

    /** Result of creating a semester's gradebooks: how many exist now and what the sync did. */
    public record GradebookCreation(UUID semesterId, long gradebooks, SyncSummary sync) {
    }
}
