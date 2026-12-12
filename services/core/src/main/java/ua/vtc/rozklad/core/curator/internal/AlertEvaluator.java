package ua.vtc.rozklad.core.curator.internal;

import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.YearMonth;
import java.util.ArrayList;
import java.util.Collection;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import ua.vtc.rozklad.core.contingent.ContingentQueries;
import ua.vtc.rozklad.core.contingent.StudentRef;
import ua.vtc.rozklad.core.curator.CuratorExcuse;
import ua.vtc.rozklad.core.curator.CuratorExcuseRepository;
import ua.vtc.rozklad.core.curator.CuratorRules;
import ua.vtc.rozklad.core.curator.ExcuseRange;
import ua.vtc.rozklad.core.curator.internal.AttendanceTally.Counted;
import ua.vtc.rozklad.core.curator.internal.AttendanceTally.Hours;
import ua.vtc.rozklad.core.curator.internal.CuratorAccess.SemesterRef;
import ua.vtc.rozklad.core.curator.internal.CuratorAlertStore.CuratedTarget;
import ua.vtc.rozklad.core.curator.internal.CuratorAlertStore.StoredRow;
import ua.vtc.rozklad.core.curator.internal.alert.AlertRules;
import ua.vtc.rozklad.core.curator.internal.alert.AlertRules.Changes;
import ua.vtc.rozklad.core.curator.internal.alert.AlertRules.Reached;
import ua.vtc.rozklad.core.curator.internal.alert.AlertRules.Stored;
import ua.vtc.rozklad.core.journal.JournalQueries;
import ua.vtc.rozklad.core.journal.StudentAbsence;
import ua.vtc.rozklad.core.shared.error.BusinessRuleException;

/**
 * Keeps {@code curator_alert} in line with the absences (C-07): the unexcused hours of a group's students in the
 * active semester, counted as on the curator's overview (the group's gradebooks, excuses by DEC-14, today clamped
 * into the semester), measured against the rule set by {@link AlertRules}. Only groups whose curator can sign in are
 * evaluated (nobody else could be told). Runs after every committed journal change of the group
 * ({@link AlertTriggers}) and nightly for every group.
 */
@Service
public class AlertEvaluator {

    private static final Logger log = LoggerFactory.getLogger(AlertEvaluator.class);

    private final CuratorAccess access;
    private final CuratorAlertStore alerts;
    private final JournalQueries journal;
    private final ContingentQueries contingent;
    private final CuratorExcuseRepository excuses;
    private final Clock clock;

    AlertEvaluator(CuratorAccess access, CuratorAlertStore alerts, JournalQueries journal,
                   ContingentQueries contingent, CuratorExcuseRepository excuses, Clock clock) {
        this.access = access;
        this.alerts = alerts;
        this.journal = journal;
        this.contingent = contingent;
        this.excuses = excuses;
        this.clock = clock;
    }

    /** The outcome of an evaluation. */
    public record Result(int raised, int suppressed, int withdrawn) {

        static final Result NONE = new Result(0, 0, 0);

        Result plus(Result other) {
            return new Result(raised + other.raised, suppressed + other.suppressed, withdrawn + other.withdrawn);
        }
    }

    /**
     * Evaluates the students of the group who are in it today (all of them for an empty {@code studentIds}, otherwise
     * only those listed). Nothing happens without an active semester or for a group nobody curates.
     */
    @Transactional
    public Result evaluateGroup(UUID groupId, Collection<UUID> studentIds) {
        List<CuratedTarget> target = alerts.curatedGroup(groupId);
        if (target.isEmpty()) {
            return Result.NONE;
        }
        CuratorAccess.Context context;
        try {
            context = access.context(null);
        } catch (BusinessRuleException noActiveSemester) {
            return Result.NONE;
        }
        return evaluate(groupId, studentIds, context);
    }

    /** Every curated group in the active semester. */
    @Transactional
    public Result evaluateAll() {
        CuratorAccess.Context context;
        try {
            context = access.context(null);
        } catch (BusinessRuleException noActiveSemester) {
            log.info("Curator alerts skipped: no active semester");
            return Result.NONE;
        }
        Result total = Result.NONE;
        for (CuratedTarget group : alerts.curatedGroups()) {
            total = total.plus(evaluate(group.groupId(), List.of(), context));
        }
        log.info("Curator alerts evaluated: {} raised, {} suppressed, {} withdrawn", total.raised(),
                total.suppressed(), total.withdrawn());
        return total;
    }

    private Result evaluate(UUID groupId, Collection<UUID> studentIds, CuratorAccess.Context context) {
        SemesterRef semester = context.semester();
        CuratorRules rules = context.rules();
        LocalDate today = LocalDate.now(clock);
        if (today.isBefore(semester.startsOn())) {
            return Result.NONE;
        }
        LocalDate asOf = CuratorReadService.asOf(semester, today);
        Set<UUID> students = new HashSet<>();
        for (StudentRef student : contingent.studentsOn(groupId, asOf)) {
            if (studentIds.isEmpty() || studentIds.contains(student.id())) {
                students.add(student.id());
            }
        }
        if (students.isEmpty()) {
            return Result.NONE;
        }
        List<StudentAbsence> absences = journal.absenceHours(groupId, semester.startsOn(), asOf).stream()
                .filter(absence -> students.contains(absence.studentId())).toList();
        List<ExcuseRange> ranges = absences.isEmpty() ? List.of()
                : excuses.findOverlapping(students, semester.startsOn(), asOf).stream()
                .map(CuratorExcuse::range).toList();
        List<Counted> counted = AttendanceTally.classify(absences, ranges);
        Map<UUID, Hours> whole = AttendanceTally.byStudent(counted);
        Map<UUID, Map<YearMonth, Hours>> monthly = AttendanceTally.byStudentAndMonth(counted);

        Map<UUID, List<Stored>> stored = new HashMap<>();
        for (StoredRow row : alerts.stored(semester.id(), students)) {
            stored.computeIfAbsent(row.studentId(), id -> new ArrayList<>()).add(row.alert());
        }
        Instant now = clock.instant();
        int raised = 0;
        int suppressed = 0;
        List<UUID> withdraw = new ArrayList<>();
        for (UUID student : students) {
            Map<YearMonth, Integer> months = new HashMap<>();
            monthly.getOrDefault(student, Map.of()).forEach((month, hours) -> months.put(month, hours.unexcused()));
            List<Reached> reached = AlertRules.reached(rules, whole.getOrDefault(student, Hours.ZERO).unexcused(),
                    months);
            Changes changes = AlertRules.changes(reached, stored.getOrDefault(student, List.of()));
            if (changes.isEmpty()) {
                continue;
            }
            for (Reached r : changes.suppress()) {
                if (alerts.insert(student, groupId, semester.id(), r, true, now)) {
                    suppressed++;
                }
            }
            for (Reached r : changes.raise()) {
                if (alerts.insert(student, groupId, semester.id(), r, false, now)) {
                    raised++;
                }
            }
            withdraw.addAll(changes.withdraw());
        }
        int withdrawn = alerts.withdraw(withdraw);
        return new Result(raised, suppressed, withdrawn);
    }
}
