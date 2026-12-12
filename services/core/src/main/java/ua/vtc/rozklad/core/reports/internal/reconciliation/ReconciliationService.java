package ua.vtc.rozklad.core.reports.internal.reconciliation;

import java.time.Clock;
import java.time.LocalDate;
import java.time.LocalTime;
import java.util.ArrayList;
import java.util.Collection;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.function.BiPredicate;
import java.util.stream.Collectors;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import ua.vtc.rozklad.core.accounting.AccountingQueries;
import ua.vtc.rozklad.core.accounting.DisciplineProgress;
import ua.vtc.rozklad.core.calendar.CalendarQueries;
import ua.vtc.rozklad.core.calendar.PairTime;
import ua.vtc.rozklad.core.calendar.SemesterInfo;
import ua.vtc.rozklad.core.catalog.CatalogQueries;
import ua.vtc.rozklad.core.catalog.DisciplineRef;
import ua.vtc.rozklad.core.catalog.GroupInfo;
import ua.vtc.rozklad.core.catalog.GroupRef;
import ua.vtc.rozklad.core.catalog.TeacherInfo;
import ua.vtc.rozklad.core.journal.GradebookRole;
import ua.vtc.rozklad.core.journal.JournalLessonColumns;
import ua.vtc.rozklad.core.journal.JournalLessonColumns.GradebookLessons;
import ua.vtc.rozklad.core.journal.JournalQueries;
import ua.vtc.rozklad.core.journal.JournalTopicQueries;
import ua.vtc.rozklad.core.journal.TopicProgress;
import ua.vtc.rozklad.core.journal.VisibleGradebook;
import ua.vtc.rozklad.core.reports.internal.ReportProblems;
import ua.vtc.rozklad.core.reports.internal.reconciliation.JournalHealth.Issue;
import ua.vtc.rozklad.core.reports.internal.reconciliation.JournalHealth.Row;
import ua.vtc.rozklad.core.reports.internal.reconciliation.JournalHealth.Semester;
import ua.vtc.rozklad.core.reports.internal.reconciliation.JournalHealth.Totals;
import ua.vtc.rozklad.core.shared.error.NotFoundException;
import ua.vtc.rozklad.core.shared.text.UkrainianText;

/**
 * J-10 «Стан журналів»: the plan (the accounting ledger, {@link AccountingQueries#progressOfGroups}), the timetable
 * (the journal's LESSON columns are its pairs) and the journal (cells, orphaned columns, the topic plan) side by side
 * for every gradebook of the scope. A teacher sees the gradebooks they own, substitute in or curate; the admin sees
 * every active group of the college or one group.
 *
 * <p>Statements beyond the ledger's own reads (it reads the lessons group by group) are fixed whatever the number
 * of gradebooks: the semester, the caller's teacher and visible gradebooks, the columns (one), the topic plans,
 * group and discipline names (one each), today's bells and hours per pair ({@code ReconciliationIT}).
 */
@Service
@Transactional(readOnly = true)
public class ReconciliationService {

    private final CatalogQueries catalog;
    private final CalendarQueries calendar;
    private final AccountingQueries accounting;
    private final JournalQueries journal;
    private final JournalLessonColumns lessonColumns;
    private final JournalTopicQueries topics;
    private final Clock clock;

    public ReconciliationService(CatalogQueries catalog, CalendarQueries calendar, AccountingQueries accounting,
                                 JournalQueries journal, JournalLessonColumns lessonColumns,
                                 JournalTopicQueries topics, Clock clock) {
        this.catalog = catalog;
        this.calendar = calendar;
        this.accounting = accounting;
        this.journal = journal;
        this.lessonColumns = lessonColumns;
        this.topics = topics;
        this.clock = clock;
    }

    /**
     * The caller's own gradebooks (owner, substitute, curator; not the read-only VIEWER ones).
     *
     * @throws org.springframework.web.ErrorResponseException 403 {@code ACCOUNT_NOT_LINKED_TO_TEACHER} for an account
     *                                                        without a teacher record
     * @throws NotFoundException                              for an unknown semester
     */
    public JournalHealth forTeacher(UUID accountId, UUID semesterId) {
        TeacherInfo teacher = (accountId == null ? Optional.<TeacherInfo>empty() : catalog.teacherByAccount(accountId))
                .orElseThrow(ReportProblems::notLinkedToTeacher);
        SemesterInfo semester = semester(semesterId);
        Map<UUID, GradebookRole> roles = new LinkedHashMap<>();
        Set<UUID> groupIds = new LinkedHashSet<>();
        for (VisibleGradebook visible : journal.gradebooksVisibleTo(teacher.id(), semester.id())) {
            if (visible.role() == GradebookRole.VIEWER || visible.role() == GradebookRole.ADMIN) {
                continue;
            }
            roles.put(visible.gradebook().id(), visible.role());
            groupIds.add(visible.gradebook().groupId());
        }
        List<GradebookLessons> books = groupIds.isEmpty() ? List.of()
                : lessonColumns.lessonColumns(semester.id(), groupIds).stream()
                        .filter(book -> roles.containsKey(book.gradebookId())).toList();
        return build(semester, groupIds, books, roles, teacher.id(), false);
    }

    /**
     * Every active group of the college, or only {@code groupId}; disciplines of the load without a gradebook are
     * listed too.
     *
     * @throws NotFoundException for an unknown semester or group
     */
    public JournalHealth forAdmin(UUID semesterId, UUID groupId) {
        SemesterInfo semester = semester(semesterId);
        List<UUID> groupIds = groupId != null
                ? List.of(catalog.group(groupId).map(GroupInfo::id)
                        .orElseThrow(() -> NotFoundException.of("Групу", groupId)))
                : catalog.activeGroups().stream().map(GroupInfo::id).toList();
        List<GradebookLessons> books = groupIds.isEmpty() ? List.of()
                : lessonColumns.lessonColumns(semester.id(), groupIds);
        return build(semester, groupIds, books, Map.of(), null, true);
    }

    private JournalHealth build(SemesterInfo semester, Collection<UUID> groupIds, List<GradebookLessons> books,
                                Map<UUID, GradebookRole> roles, UUID teacherId, boolean withoutGradebooks) {
        LocalDate today = LocalDate.now(clock);
        int hoursPerPair = accounting.hoursPerPair();
        Semester header = new Semester(semester.id(), semester.name(), semester.startsOn(), semester.endsOn());
        if (groupIds.isEmpty()) {
            return new JournalHealth(header, today, hoursPerPair, new Totals(0, 0, 0, 0, 0, 0, 0), List.of());
        }
        Map<UUID, Map<UUID, DisciplineProgress>> progress = accounting.progressOfGroups(semester.id(), groupIds);
        Map<UUID, TopicProgress> plans = books.isEmpty() ? Map.of()
                : topics.topicProgress(books.stream().map(GradebookLessons::gradebookId).toList());

        // the load's disciplines without a gradebook (the admin's view only)
        Set<String> withBook = books.stream().map(book -> book.groupId() + "|" + book.disciplineId())
                .collect(Collectors.toSet());
        List<Missing> missing = new ArrayList<>();
        if (withoutGradebooks) {
            progress.forEach((group, byDiscipline) -> byDiscipline.keySet().stream()
                    .filter(discipline -> !withBook.contains(group + "|" + discipline))
                    .forEach(discipline -> missing.add(new Missing(group, discipline))));
        }

        Set<UUID> groupsNamed = new LinkedHashSet<>();
        Set<UUID> disciplinesNamed = new LinkedHashSet<>();
        books.forEach(book -> {
            groupsNamed.add(book.groupId());
            disciplinesNamed.add(book.disciplineId());
        });
        missing.forEach(row -> {
            groupsNamed.add(row.groupId());
            disciplinesNamed.add(row.disciplineId());
        });
        Map<UUID, GroupRef> groups = groupsNamed.isEmpty() ? Map.of() : catalog.groupRefs(groupsNamed);
        Map<UUID, DisciplineRef> disciplines = disciplinesNamed.isEmpty() ? Map.of()
                : catalog.disciplineRefs(disciplinesNamed);
        BiPredicate<LocalDate, Integer> ended = books.isEmpty() ? (date, pair) -> date.isBefore(today)
                : endedLessons(today);

        List<Row> rows = new ArrayList<>();
        for (GradebookLessons book : books) {
            GroupRef group = groups.get(book.groupId());
            DisciplineRef discipline = disciplines.get(book.disciplineId());
            if (group == null || discipline == null) {
                continue; // a catalog row deleted under a gradebook: nothing to name, nothing to fix here
            }
            rows.add(Reconciler.row(new Reconciler.Input(book, group, discipline, roles.get(book.gradebookId()),
                    progress.getOrDefault(book.groupId(), Map.of()).get(book.disciplineId()),
                    plans.get(book.gradebookId()), teacherId, ended, hoursPerPair)));
        }
        for (Missing row : missing) {
            GroupRef group = groups.get(row.groupId());
            DisciplineRef discipline = disciplines.get(row.disciplineId());
            if (group != null && discipline != null) {
                rows.add(Reconciler.row(new Reconciler.Input(null, group, discipline, null,
                        progress.get(row.groupId()).get(row.disciplineId()), null, null, ended, hoursPerPair)));
            }
        }
        rows.sort(Reconciler.order(UkrainianText.collator()));
        return new JournalHealth(header, today, hoursPerPair, totals(rows), rows);
    }

    private static Totals totals(List<Row> rows) {
        int withIssues = 0;
        int empty = 0;
        int orphans = 0;
        int outOfSync = 0;
        int lag = 0;
        int behind = 0;
        for (Row row : rows) {
            withIssues += row.issues().isEmpty() ? 0 : 1;
            empty += row.journal().emptyCount();
            orphans += row.journal().orphanCount();
            outOfSync += row.issues().contains(Issue.OUT_OF_SYNC) ? 1 : 0;
            lag += row.topics() == null ? 0 : row.topics().lagPairs();
            behind += row.issues().contains(Issue.BEHIND_PLAN) ? 1 : 0;
        }
        return new Totals(rows.size(), withIssues, empty, orphans, outOfSync, lag, behind);
    }

    private SemesterInfo semester(UUID semesterId) {
        if (semesterId != null) {
            return calendar.semester(semesterId).orElseThrow(() -> NotFoundException.of("Семестр", semesterId));
        }
        return calendar.semesterOn(LocalDate.now(clock)).or(calendar::activeSemester)
                .orElseThrow(() -> new NotFoundException("Поточного семестру не знайдено: оберіть семестр."));
    }

    /** The ledger's rule: a past day, or today once the pair's bell has rung. */
    private BiPredicate<LocalDate, Integer> endedLessons(LocalDate today) {
        LocalTime now = LocalTime.now(clock);
        Map<Integer, LocalTime> todayEnds = calendar.bellSlots(today).stream()
                .collect(Collectors.toMap(PairTime::pair, PairTime::endsAt, (first, second) -> first));
        return (date, pair) -> date.isBefore(today)
                || (date.isEqual(today) && todayEnds.containsKey(pair) && !todayEnds.get(pair).isAfter(now));
    }

    private record Missing(UUID groupId, UUID disciplineId) {
    }
}
