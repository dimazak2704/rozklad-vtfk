package ua.vtc.rozklad.core.curator.internal;

import java.time.Clock;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import ua.vtc.rozklad.core.contingent.ContingentQueries;
import ua.vtc.rozklad.core.contingent.StudentRef;
import ua.vtc.rozklad.core.curator.CuratorExcuse;
import ua.vtc.rozklad.core.curator.CuratorExcuseRepository;
import ua.vtc.rozklad.core.curator.ExcuseRange;
import ua.vtc.rozklad.core.curator.internal.AttendanceTally.Counted;
import ua.vtc.rozklad.core.curator.internal.CuratorAlertStore.CuratedTarget;
import ua.vtc.rozklad.core.curator.internal.CuratorAlertStore.PendingAlert;
import ua.vtc.rozklad.core.curator.internal.CuratorNotifyDtos.AlertDto;
import ua.vtc.rozklad.core.curator.internal.CuratorNotifyDtos.CuratorDigestsDto;
import ua.vtc.rozklad.core.curator.internal.CuratorNotifyDtos.CuratorDto;
import ua.vtc.rozklad.core.curator.internal.CuratorNotifyDtos.DayAbsencesDto;
import ua.vtc.rozklad.core.curator.internal.CuratorNotifyDtos.DayGradesDto;
import ua.vtc.rozklad.core.curator.internal.CuratorNotifyDtos.GroupDigestDto;
import ua.vtc.rozklad.core.curator.internal.CuratorNotifyDtos.GroupDto;
import ua.vtc.rozklad.core.curator.internal.CuratorNotifyDtos.StudentDayDto;
import ua.vtc.rozklad.core.curator.internal.CuratorNotifyDtos.StudentDto;
import ua.vtc.rozklad.core.curator.internal.CuratorNotifyDtos.StudentGradesDto;
import ua.vtc.rozklad.core.journal.JournalDayActivity;
import ua.vtc.rozklad.core.journal.JournalDayActivity.DayActivity;
import ua.vtc.rozklad.core.journal.JournalDayActivity.GroupAbsence;
import ua.vtc.rozklad.core.journal.JournalDayActivity.GroupGrade;
import ua.vtc.rozklad.core.journal.StudentAbsence;

/**
 * The curator's daily summaries and threshold alerts for notification (C-07, lane 3-3a). A fixed number of
 * statements for the whole college, whatever the number of groups: the curated groups with their undelivered
 * alerts, the date's journal cells ({@link JournalDayActivity}, with the hours of a pair), the excuses of the absent
 * students and the students' names.
 * Whether the date is a study day is notification's question (it skips non-study and empty days, DEC-20).
 */
@Service
public class CuratorDigestService {

    /** How far back a summary may be asked for (a delayed run the next morning, a dev cron). */
    public static final int MAX_DAYS_BACK = 7;

    private final CuratorAlertStore alerts;
    private final JournalDayActivity journal;
    private final CuratorExcuseRepository excuses;
    private final ContingentQueries contingent;
    private final Clock clock;

    CuratorDigestService(CuratorAlertStore alerts, JournalDayActivity journal, CuratorExcuseRepository excuses,
                         ContingentQueries contingent, Clock clock) {
        this.alerts = alerts;
        this.journal = journal;
        this.excuses = excuses;
        this.contingent = contingent;
        this.clock = clock;
    }

    @Transactional(readOnly = true)
    public CuratorDigestsDto digests(LocalDate date, boolean alertsOnly) {
        CuratorAlertStore.Snapshot snapshot = alerts.curatedGroupsWithPending();
        List<CuratedTarget> targets = snapshot.groups();
        if (targets.isEmpty()) {
            return new CuratorDigestsDto(date, clock.instant(), alertsOnly, List.of());
        }
        Map<UUID, CuratedTarget> byGroup = new LinkedHashMap<>();
        targets.forEach(target -> byGroup.put(target.groupId(), target));

        Map<UUID, List<PendingAlert>> pending = snapshot.alerts().stream()
                .collect(Collectors.groupingBy(PendingAlert::groupId));

        Map<UUID, List<Counted>> absences = new HashMap<>();
        Map<UUID, List<GroupGrade>> grades = new HashMap<>();
        if (!alertsOnly) {
            DayActivity day = journal.lessonsOn(date);
            List<GroupAbsence> ofCurated = day.absences().stream()
                    .filter(absence -> byGroup.containsKey(absence.groupId())).toList();
            Set<UUID> unexcusedStudents = ofCurated.stream().map(GroupAbsence::absence)
                    .filter(absence -> !absence.excused()).map(StudentAbsence::studentId)
                    .collect(Collectors.toSet());
            List<ExcuseRange> ranges = unexcusedStudents.isEmpty() ? List.of()
                    : excuses.findOverlapping(unexcusedStudents, date, date).stream().map(CuratorExcuse::range)
                    .toList();
            Map<UUID, List<StudentAbsence>> rawByGroup = ofCurated.stream().collect(Collectors.groupingBy(
                    GroupAbsence::groupId, Collectors.mapping(GroupAbsence::absence, Collectors.toList())));
            rawByGroup.forEach((group, list) -> absences.put(group, AttendanceTally.classify(list, ranges)));
            day.grades().stream().filter(grade -> byGroup.containsKey(grade.groupId()))
                    .forEach(grade -> grades.computeIfAbsent(grade.groupId(), id -> new ArrayList<>()).add(grade));
        }

        Set<UUID> named = new HashSet<>();
        pending.values().forEach(list -> list.forEach(alert -> named.add(alert.studentId())));
        absences.values().forEach(list -> list.forEach(c -> named.add(c.absence().studentId())));
        grades.values().forEach(list -> list.stream().filter(GroupGrade::unsatisfactory)
                .forEach(grade -> named.add(grade.studentId())));
        Map<UUID, StudentRef> names = named.isEmpty() ? Map.of() : contingent.studentRefs(named);

        List<GroupDigestDto> groups = new ArrayList<>();
        for (CuratedTarget target : byGroup.values()) {
            List<AlertDto> groupAlerts = pending.getOrDefault(target.groupId(), List.of()).stream()
                    .map(alert -> new AlertDto(alert.id(), student(alert.studentId(), names),
                            CuratorAlertStore.KIND_ABSENCES, alert.level(), alert.threshold(), alert.period(),
                            alert.measuredHours(), alert.raisedAt()))
                    .toList();
            DayAbsencesDto dayAbsences = absences(absences.getOrDefault(target.groupId(), List.of()), names);
            DayGradesDto dayGrades = grades(grades.getOrDefault(target.groupId(), List.of()), names);
            if (groupAlerts.isEmpty() && dayAbsences.students() == 0 && dayGrades.count() == 0) {
                continue;
            }
            groups.add(new GroupDigestDto(new GroupDto(target.groupId(), target.code()),
                    new CuratorDto(target.teacherId(), target.accountId()), dayAbsences, dayGrades, groupAlerts));
        }
        return new CuratorDigestsDto(date, clock.instant(), alertsOnly, groups);
    }

    /** Marks delivered alerts; idempotent. */
    @Transactional
    public int ack(Collection<UUID> ids) {
        return alerts.ack(Set.copyOf(ids), clock.instant());
    }

    private static DayAbsencesDto absences(List<Counted> counted, Map<UUID, StudentRef> names) {
        if (counted.isEmpty()) {
            return DayAbsencesDto.NONE;
        }
        Map<UUID, int[]> perStudent = new LinkedHashMap<>();
        int hours = 0;
        int unexcused = 0;
        for (Counted c : counted) {
            int[] sums = perStudent.computeIfAbsent(c.absence().studentId(), id -> new int[3]);
            AttendanceTally.Hours h = c.hours();
            sums[0]++;
            sums[1] += h.total();
            sums[2] += h.unexcused();
            hours += h.total();
            unexcused += h.unexcused();
        }
        List<StudentDayDto> rows = perStudent.entrySet().stream()
                .map(entry -> new StudentDayDto(student(entry.getKey(), names), entry.getValue()[0],
                        entry.getValue()[1], entry.getValue()[2]))
                .sorted(Comparator.comparingInt(StudentDayDto::unexcusedHours).reversed()
                        .thenComparing(row -> names.get(row.student().id()), nullsLastRoster()))
                .toList();
        return new DayAbsencesDto(rows.size(), hours, unexcused, rows);
    }

    private static DayGradesDto grades(List<GroupGrade> list, Map<UUID, StudentRef> names) {
        if (list.isEmpty()) {
            return DayGradesDto.NONE;
        }
        Map<UUID, Integer> bad = new LinkedHashMap<>();
        list.stream().filter(GroupGrade::unsatisfactory).forEach(grade -> bad.merge(grade.studentId(), 1,
                Integer::sum));
        List<StudentGradesDto> rows = bad.entrySet().stream()
                .map(entry -> new StudentGradesDto(student(entry.getKey(), names), entry.getValue()))
                .sorted(Comparator.comparing((StudentGradesDto row) -> names.get(row.student().id()),
                        nullsLastRoster()))
                .toList();
        return new DayGradesDto(list.size(), bad.values().stream().mapToInt(Integer::intValue).sum(), rows);
    }

    private static Comparator<StudentRef> nullsLastRoster() {
        return Comparator.nullsLast(StudentRef.ROSTER_ORDER);
    }

    private static StudentDto student(UUID id, Map<UUID, StudentRef> names) {
        StudentRef ref = names.get(id);
        return new StudentDto(id, ref == null ? "?" : ref.shortName());
    }
}
