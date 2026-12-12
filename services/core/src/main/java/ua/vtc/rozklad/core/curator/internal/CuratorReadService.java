package ua.vtc.rozklad.core.curator.internal;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Clock;
import java.time.LocalDate;
import java.time.YearMonth;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Stream;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import ua.vtc.rozklad.core.catalog.CatalogQueries;
import ua.vtc.rozklad.core.catalog.DisciplineRef;
import ua.vtc.rozklad.core.catalog.UkrainianOrder;
import ua.vtc.rozklad.core.contingent.ContingentQueries;
import ua.vtc.rozklad.core.contingent.GroupMember;
import ua.vtc.rozklad.core.contingent.StudentRef;
import ua.vtc.rozklad.core.curator.AbsenceLevel;
import ua.vtc.rozklad.core.curator.CuratorExcuse;
import ua.vtc.rozklad.core.curator.CuratorExcuseRepository;
import ua.vtc.rozklad.core.curator.CuratorRules;
import ua.vtc.rozklad.core.curator.ExcuseRange;
import ua.vtc.rozklad.core.curator.internal.AttendanceTally.Counted;
import ua.vtc.rozklad.core.curator.internal.AttendanceTally.Hours;
import ua.vtc.rozklad.core.curator.internal.CuratorAccess.GroupAccess;
import ua.vtc.rozklad.core.curator.internal.CuratorAccess.GroupContext;
import ua.vtc.rozklad.core.curator.internal.CuratorAccess.SemesterRef;
import ua.vtc.rozklad.core.curator.internal.CuratorDtos.AbsenceDto;
import ua.vtc.rozklad.core.curator.internal.CuratorDtos.AttendanceBy;
import ua.vtc.rozklad.core.curator.internal.CuratorDtos.AttendanceColumnDto;
import ua.vtc.rozklad.core.curator.internal.CuratorDtos.AttendanceDto;
import ua.vtc.rozklad.core.curator.internal.CuratorDtos.AttendanceRowDto;
import ua.vtc.rozklad.core.curator.internal.CuratorDtos.AttentionDto;
import ua.vtc.rozklad.core.curator.internal.CuratorDtos.CuratedGroupDto;
import ua.vtc.rozklad.core.curator.internal.CuratorDtos.CuratorRefDto;
import ua.vtc.rozklad.core.curator.internal.CuratorDtos.DisciplineDto;
import ua.vtc.rozklad.core.curator.internal.CuratorDtos.ExcuseDto;
import ua.vtc.rozklad.core.curator.internal.CuratorDtos.GroupDto;
import ua.vtc.rozklad.core.curator.internal.CuratorDtos.HoursDto;
import ua.vtc.rozklad.core.curator.internal.CuratorDtos.OverviewDto;
import ua.vtc.rozklad.core.curator.internal.CuratorDtos.SemesterDto;
import ua.vtc.rozklad.core.curator.internal.CuratorDtos.StudentAbsencesDto;
import ua.vtc.rozklad.core.curator.internal.CuratorDtos.StudentDto;
import ua.vtc.rozklad.core.curator.internal.CuratorDtos.ThresholdsDto;
import ua.vtc.rozklad.core.journal.GradeAggregate;
import ua.vtc.rozklad.core.journal.GradebookRef;
import ua.vtc.rozklad.core.journal.JournalQueries;
import ua.vtc.rozklad.core.journal.StudentAbsence;
import ua.vtc.rozklad.core.shared.security.CurrentUser;

/**
 * The curator's reads (C-01, C-02, C-03): the curated groups, the group overview, the attendance matrix in hours and
 * one student's absences. Hours are counted from the semester start to {@code asOf} = today clamped into the
 * semester; an absence is excused by its mark's flag or by an excuse of the student (DEC-14); levels follow the rule
 * set. Each read has a fixed number of statements whatever the size of the group (asserted in {@code CuratorReadIT}).
 */
@Service
public class CuratorReadService {

    private static final String[] MONTHS = {"січень", "лютий", "березень", "квітень", "травень", "червень",
            "липень", "серпень", "вересень", "жовтень", "листопад", "грудень"};

    private final CuratorAccess access;
    private final JournalQueries journal;
    private final ContingentQueries contingent;
    private final CatalogQueries catalog;
    private final CuratorExcuseRepository excuses;
    private final Clock clock;

    CuratorReadService(CuratorAccess access, JournalQueries journal, ContingentQueries contingent,
                       CatalogQueries catalog, CuratorExcuseRepository excuses, Clock clock) {
        this.access = access;
        this.journal = journal;
        this.contingent = contingent;
        this.catalog = catalog;
        this.excuses = excuses;
        this.clock = clock;
    }

    /** Curated active groups (every active group for an admin) with today's student counts. Two statements. */
    @Transactional(readOnly = true)
    public List<CuratedGroupDto> groups(CurrentUser user) {
        List<GroupAccess> groups = access.groups(user);
        if (groups.isEmpty()) {
            return List.of();
        }
        LocalDate today = LocalDate.now(clock);
        Map<UUID, Integer> counts = contingent.memberCounts(groups.stream().map(GroupAccess::id).toList(), today,
                today);
        return groups.stream().map(group -> new CuratedGroupDto(group.id(), group.code(), group.course(),
                counts.getOrDefault(group.id(), 0), curator(group), group.mine())).toList();
    }

    /** The KPI tiles of the group; see {@link OverviewDto}. */
    @Transactional(readOnly = true)
    public Etagged<OverviewDto> overview(UUID groupId, UUID semesterId, CurrentUser user) {
        GroupContext context = access.groupContext(groupId, semesterId, user);
        SemesterRef semester = context.semester();
        LocalDate today = LocalDate.now(clock);
        LocalDate asOf = asOf(semester, today);
        CuratorRules rules = context.rules();

        List<GroupMember> members = contingent.members(groupId, semester.startsOn(), semester.endsOn());
        Map<UUID, StudentRef> roster = roster(members);
        Tally tally = tally(groupId, semester.startsOn(), asOf, roster.keySet());
        List<Counted> counted = tally.counted();
        Map<UUID, Hours> whole = AttendanceTally.byStudent(counted);
        Map<UUID, Map<YearMonth, Hours>> monthly = AttendanceTally.byStudentAndMonth(counted);

        List<AttentionDto> attention = new ArrayList<>();
        int overWarn = 0;
        int overCritical = 0;
        for (StudentRef student : roster.values()) {
            Hours hours = whole.getOrDefault(student.id(), Hours.ZERO);
            List<Hours> months = List.copyOf(monthly.getOrDefault(student.id(), Map.of()).values());
            AbsenceLevel level = AttendanceTally.level(rules, hours, months);
            if (level.atLeast(AbsenceLevel.WARN)) {
                overWarn++;
                if (level == AbsenceLevel.CRITICAL) {
                    overCritical++;
                }
                attention.add(new AttentionDto(student(student),
                        AttendanceTally.measured(rules, hours, months), level));
            }
        }
        attention.sort(Comparator.comparingInt(AttentionDto::unexcusedHours).reversed());

        Set<UUID> studying = new HashSet<>();
        members.stream().filter(member -> member.covers(asOf)).forEach(member -> studying.add(member.student().id()));
        int absentToday = asOf.equals(today) ? (int) counted.stream()
                .filter(c -> c.absence().date().equals(today)).map(c -> c.absence().studentId()).distinct().count()
                : 0;
        List<GradeAggregate> aggregates = journal.gradeAggregates(groupId, semester.id());
        int studentsWithTwos = (int) aggregates.stream().filter(a -> a.twos() > 0 && roster.containsKey(a.studentId()))
                .map(GradeAggregate::studentId).distinct().count();
        int notCertified = aggregates.stream().filter(a -> roster.containsKey(a.studentId()))
                .mapToInt(GradeAggregate::notCertified).sum();
        int activeExcuses = (int) tally.excuses().stream().filter(e -> !asOf.isBefore(e.from()) && !asOf.isAfter(e.to()))
                .count();

        OverviewDto body = new OverviewDto(group(context.group()), semester(semester), asOf, thresholds(rules),
                studying.size(), absentToday, HoursDto.of(AttendanceTally.sum(whole.values())), overWarn,
                overCritical, studentsWithTwos, notCertified, activeExcuses, List.copyOf(attention));
        return Etagged.of(body);
    }

    /** The matrix of hours by month or by discipline; see {@link AttendanceDto}. */
    @Transactional(readOnly = true)
    public Etagged<AttendanceDto> attendance(UUID groupId, UUID semesterId, AttendanceBy by, CurrentUser user) {
        GroupContext context = access.groupContext(groupId, semesterId, user);
        SemesterRef semester = context.semester();
        LocalDate asOf = asOf(semester, LocalDate.now(clock));
        CuratorRules rules = context.rules();

        List<GroupMember> members = contingent.members(groupId, semester.startsOn(), semester.endsOn());
        Map<UUID, StudentRef> roster = roster(members);
        List<Counted> counted = tally(groupId, semester.startsOn(), asOf, roster.keySet()).counted();
        Map<UUID, Hours> whole = AttendanceTally.byStudent(counted);
        Map<UUID, Map<YearMonth, Hours>> monthly = AttendanceTally.byStudentAndMonth(counted);

        List<AttendanceColumnDto> columns;
        Map<UUID, Map<String, Hours>> cells = new HashMap<>();
        if (by == AttendanceBy.MONTH) {
            columns = monthColumns(semester);
            monthly.forEach((student, months) -> months.forEach((month, hours) ->
                    cells.computeIfAbsent(student, id -> new HashMap<>()).put(month.toString(), hours)));
        } else {
            columns = disciplineColumns(groupId, semester, counted);
            AttendanceTally.byStudentAndDiscipline(counted).forEach((student, disciplines) ->
                    disciplines.forEach((discipline, hours) ->
                            cells.computeIfAbsent(student, id -> new HashMap<>()).put(discipline.toString(), hours)));
        }

        Map<UUID, Span> spans = spans(members);
        List<AttendanceRowDto> rows = new ArrayList<>();
        Hours[] totals = new Hours[columns.size()];
        java.util.Arrays.fill(totals, Hours.ZERO);
        for (StudentRef student : roster.values()) {
            Map<String, Hours> own = cells.getOrDefault(student.id(), Map.of());
            List<HoursDto> row = new ArrayList<>(columns.size());
            for (int i = 0; i < columns.size(); i++) {
                Hours hours = own.getOrDefault(columns.get(i).key(), Hours.ZERO);
                totals[i] = totals[i].plus(hours);
                row.add(HoursDto.of(hours));
            }
            Hours hours = whole.getOrDefault(student.id(), Hours.ZERO);
            List<Hours> months = List.copyOf(monthly.getOrDefault(student.id(), Map.of()).values());
            Span span = spans.get(student.id());
            rows.add(new AttendanceRowDto(student(student), span.from(), span.to(), span.covers(asOf),
                    List.copyOf(row), HoursDto.of(hours), AttendanceTally.measured(rules, hours, months),
                    AttendanceTally.level(rules, hours, months)));
        }
        AttendanceDto body = new AttendanceDto(group(context.group()), semester(semester), asOf, by,
                thresholds(rules), columns, List.copyOf(rows),
                Stream.of(totals).map(HoursDto::of).toList(), HoursDto.of(AttendanceTally.sum(whole.values())));
        return Etagged.of(body);
    }

    /**
     * One student's absences and excuses in the semester (in every group they were in: the thresholds count the
     * student's whole semester); see the DTO. The personal note of an excuse entered in another group is hidden
     * from a curator (admins see it).
     */
    @Transactional(readOnly = true)
    public StudentAbsencesDto studentAbsences(UUID studentId, UUID semesterId, CurrentUser user) {
        CuratorAccess.Context context = access.context(semesterId);
        SemesterRef semester = context.semester();
        GroupAccess group = access.studentGroup(studentId, semester.startsOn(), semester.endsOn(), user);
        StudentRef student = contingent.studentRefs(List.of(studentId)).get(studentId);
        if (student == null) {
            throw CuratorProblems.studentNotFound();
        }
        LocalDate asOf = asOf(semester, LocalDate.now(clock));
        CuratorRules rules = context.rules();
        List<StudentAbsence> absences = journal.studentAbsences(studentId, semester.startsOn(), asOf);
        List<CuratorExcuse> own = excuses.findOverlapping(List.of(studentId), semester.startsOn(), semester.endsOn());
        List<Counted> counted = AttendanceTally.classify(absences,
                own.stream().map(CuratorExcuse::range).toList());
        Map<UUID, DisciplineRef> disciplines = counted.isEmpty() ? Map.of()
                : catalog.disciplineRefs(counted.stream().map(c -> c.absence().disciplineId()).distinct().toList());

        Hours whole = AttendanceTally.sum(counted.stream().map(Counted::hours).toList());
        List<Hours> months = List.copyOf(AttendanceTally.byStudentAndMonth(counted)
                .getOrDefault(studentId, Map.of()).values());
        List<AbsenceDto> rows = counted.stream().map(c -> {
            StudentAbsence absence = c.absence();
            DisciplineRef discipline = disciplines.get(absence.disciplineId());
            return new AbsenceDto(absence.date(), absence.pair(), discipline == null
                    ? new DisciplineDto(absence.disciplineId(), "?", "?")
                    : new DisciplineDto(discipline.id(), discipline.shortName(), discipline.name()),
                    absence.hours(), c.excused(), c.excusedBy(), c.excuseId());
        }).toList();
        Map<UUID, Integer> covered = coveredHours(counted);
        List<ExcuseDto> excuseRows = own.stream()
                .map(excuse -> ExcuseMapper.dto(excuse, student, group.id(), covered.getOrDefault(excuse.getId(), 0),
                        user.isAdmin()))
                .toList();
        return new StudentAbsencesDto(student(student), group(group), semester(semester), asOf, thresholds(rules),
                HoursDto.of(whole), AttendanceTally.measured(rules, whole, months),
                AttendanceTally.level(rules, whole, months), rows, excuseRows);
    }

    // ------------------------------------------------------------------ shared pieces

    /** Hours each excuse made excused (absences already excused by their mark are not the excuse's). */
    static Map<UUID, Integer> coveredHours(List<Counted> counted) {
        Map<UUID, Integer> covered = new HashMap<>();
        for (Counted c : counted) {
            if (c.excuseId() != null) {
                covered.merge(c.excuseId(), c.absence().hours(), Integer::sum);
            }
        }
        return covered;
    }

    /**
     * Each student's unexcused hours in the group from the semester start to {@code asOf} and their level (two
     * statements: the absences and the excuses; none for an empty roster). Students without absences are absent
     * from the map: read them as {@link Standing#NONE}.
     */
    Map<UUID, Standing> standings(UUID groupId, SemesterRef semester, LocalDate asOf, Set<UUID> students,
                                  CuratorRules rules) {
        List<Counted> counted = tally(groupId, semester.startsOn(), asOf, students).counted();
        Map<UUID, Hours> whole = AttendanceTally.byStudent(counted);
        Map<UUID, Map<YearMonth, Hours>> monthly = AttendanceTally.byStudentAndMonth(counted);
        Map<UUID, Standing> standings = new HashMap<>();
        whole.forEach((student, hours) -> {
            List<Hours> months = List.copyOf(monthly.getOrDefault(student, Map.of()).values());
            standings.put(student, new Standing(hours, AttendanceTally.measured(rules, hours, months),
                    AttendanceTally.level(rules, hours, months)));
        });
        return standings;
    }

    /** One student's absences against the rule set. */
    record Standing(Hours hours, int measured, AbsenceLevel level) {

        static final Standing NONE = new Standing(Hours.ZERO, 0, AbsenceLevel.NONE);
    }

    /** The group's absences over {@code [from, asOf]} classified against the excuses of its students. */
    private Tally tally(UUID groupId, LocalDate from, LocalDate asOf, Set<UUID> students) {
        if (students.isEmpty() || asOf.isBefore(from)) {
            return new Tally(List.of(), List.of());
        }
        List<StudentAbsence> absences = journal.absenceHours(groupId, from, asOf);
        List<ExcuseRange> ranges = excuses.findOverlapping(students, from, asOf).stream()
                .map(CuratorExcuse::range).toList();
        return new Tally(AttendanceTally.classify(absences, ranges), ranges);
    }

    private record Tally(List<Counted> counted, List<ExcuseRange> excuses) {
    }

    /** Today clamped into the semester: hours are counted up to it (a future semester has none yet). */
    static LocalDate asOf(SemesterRef semester, LocalDate today) {
        if (today.isBefore(semester.startsOn())) {
            return semester.startsOn();
        }
        return today.isAfter(semester.endsOn()) ? semester.endsOn() : today;
    }

    /** One entry per student in roster order (a student who left and came back has several spans). */
    private static Map<UUID, StudentRef> roster(List<GroupMember> members) {
        Map<UUID, StudentRef> roster = new LinkedHashMap<>();
        members.stream().map(GroupMember::student).sorted(StudentRef.ROSTER_ORDER)
                .forEach(student -> roster.putIfAbsent(student.id(), student));
        return roster;
    }

    private static Map<UUID, Span> spans(List<GroupMember> members) {
        Map<UUID, Span> spans = new HashMap<>();
        for (GroupMember member : members) {
            spans.merge(member.student().id(), new Span(member.from(), member.to(), List.of(member)), Span::merge);
        }
        return spans;
    }

    private List<AttendanceColumnDto> monthColumns(SemesterRef semester) {
        List<AttendanceColumnDto> columns = new ArrayList<>();
        for (YearMonth month = YearMonth.from(semester.startsOn()); !month.isAfter(YearMonth.from(semester.endsOn()));
             month = month.plusMonths(1)) {
            String label = MONTHS[month.getMonthValue() - 1];
            columns.add(new AttendanceColumnDto(month.toString(), label, month.toString(), null,
                    label + " " + month.getYear()));
        }
        return columns;
    }

    /** The disciplines of the group's gradebooks in the semester and of any counted absence, by short name. */
    private List<AttendanceColumnDto> disciplineColumns(UUID groupId, SemesterRef semester, List<Counted> counted) {
        Set<UUID> ids = new LinkedHashSet<>();
        journal.gradebooksOfGroup(groupId, semester.id()).stream().map(GradebookRef::disciplineId).forEach(ids::add);
        counted.forEach(c -> ids.add(c.absence().disciplineId()));
        if (ids.isEmpty()) {
            return List.of();
        }
        Map<UUID, DisciplineRef> refs = catalog.disciplineRefs(ids);
        return ids.stream()
                .map(id -> refs.getOrDefault(id, new DisciplineRef(id, "?", "?", null)))
                .sorted(Comparator.comparing(DisciplineRef::shortName, UkrainianOrder.NATURAL)
                        .thenComparing(DisciplineRef::id))
                .map(ref -> new AttendanceColumnDto(ref.id().toString(), ref.shortName(), null, ref.id(), ref.name()))
                .toList();
    }

    static GroupDto group(GroupAccess group) {
        return new GroupDto(group.id(), group.code(), group.course(), curator(group));
    }

    private static CuratorRefDto curator(GroupAccess group) {
        return group.curator() == null ? null
                : new CuratorRefDto(group.curator().id(), group.curator().shortName(), group.curator().displayName());
    }

    static SemesterDto semester(SemesterRef semester) {
        return new SemesterDto(semester.id(), semester.name(), semester.startsOn(), semester.endsOn());
    }

    static ThresholdsDto thresholds(CuratorRules rules) {
        return new ThresholdsDto(rules.absenceWarnHours(), rules.absenceCriticalHours(), rules.thresholdScope());
    }

    static StudentDto student(StudentRef student) {
        return new StudentDto(student.id(), student.shortName(), student.fullName());
    }

    /** The first and the last day of a student's spans in the group ({@code to} {@code null}: still there). */
    private record Span(LocalDate from, LocalDate to, List<GroupMember> members) {

        Span merge(Span other) {
            List<GroupMember> all = new ArrayList<>(members);
            all.addAll(other.members);
            LocalDate end = to == null || other.to == null ? null : (to.isAfter(other.to) ? to : other.to);
            return new Span(from.isBefore(other.from) ? from : other.from, end, all);
        }

        boolean covers(LocalDate date) {
            return members.stream().anyMatch(member -> member.covers(date));
        }
    }

    /** A body with a strong ETag: the SHA-256 of its content (a changed absence, excuse or rule changes it). */
    public record Etagged<T>(String etag, T body) {

        static <T> Etagged<T> of(T body) {
            return new Etagged<>("\"" + sha256(body.toString()).substring(0, 32) + "\"", body);
        }

        /** {@code If-None-Match}: a list of tags or {@code *}; a weak tag matches too. */
        public boolean matches(String ifNoneMatch) {
            return ifNoneMatch != null && Stream.of(ifNoneMatch.split(",")).map(String::strip)
                    .map(tag -> tag.startsWith("W/") ? tag.substring(2) : tag)
                    .anyMatch(tag -> tag.equals("*") || tag.equals(etag));
        }

        private static String sha256(String text) {
            try {
                return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256")
                        .digest(text.getBytes(StandardCharsets.UTF_8)));
            } catch (NoSuchAlgorithmException impossible) {
                throw new IllegalStateException(impossible);
            }
        }
    }
}
