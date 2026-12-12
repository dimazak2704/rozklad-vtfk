package ua.vtc.rozklad.core.curator.internal;

import java.math.BigDecimal;
import java.time.Clock;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import ua.vtc.rozklad.core.contingent.ContingentQueries;
import ua.vtc.rozklad.core.contingent.GroupMember;
import ua.vtc.rozklad.core.contingent.StudentRef;
import ua.vtc.rozklad.core.curator.CuratorExcuse;
import ua.vtc.rozklad.core.curator.CuratorExcuseRepository;
import ua.vtc.rozklad.core.curator.CuratorNoteRepository;
import ua.vtc.rozklad.core.curator.CuratorRules;
import ua.vtc.rozklad.core.curator.RiskRules;
import ua.vtc.rozklad.core.curator.internal.AttendanceTally.Counted;
import ua.vtc.rozklad.core.curator.internal.AttendanceTally.Hours;
import ua.vtc.rozklad.core.curator.internal.CuratorAccess.GroupAccess;
import ua.vtc.rozklad.core.curator.internal.CuratorAccess.GroupContext;
import ua.vtc.rozklad.core.curator.internal.CuratorAccess.SemesterRef;
import ua.vtc.rozklad.core.curator.internal.CuratorDtos.HoursDto;
import ua.vtc.rozklad.core.curator.internal.CuratorInsightDtos.AttendanceSummaryDto;
import ua.vtc.rozklad.core.curator.internal.CuratorInsightDtos.CardGradeDto;
import ua.vtc.rozklad.core.curator.internal.CuratorInsightDtos.GradeCellDto;
import ua.vtc.rozklad.core.curator.internal.CuratorInsightDtos.GradeDisciplineDto;
import ua.vtc.rozklad.core.curator.internal.CuratorInsightDtos.GradesRowDto;
import ua.vtc.rozklad.core.curator.internal.CuratorInsightDtos.GroupGradesDto;
import ua.vtc.rozklad.core.curator.internal.CuratorInsightDtos.NoteDto;
import ua.vtc.rozklad.core.curator.internal.CuratorInsightDtos.RiskSummaryDto;
import ua.vtc.rozklad.core.curator.internal.CuratorInsightDtos.StudentCardDto;
import ua.vtc.rozklad.core.curator.internal.CuratorInsightDtos.StudentLabelDto;
import ua.vtc.rozklad.core.journal.GradeAggregate;
import ua.vtc.rozklad.core.journal.JournalQueries;
import ua.vtc.rozklad.core.journal.JournalStudentLabels;
import ua.vtc.rozklad.core.journal.StudentAbsence;
import ua.vtc.rozklad.core.shared.security.CurrentUser;

/**
 * The curator's grades summary of the group (C-04) and the student card (C-05): grades per gradebook in the
 * gradebook's own scale with the five-point average next to them, the student's absences and risk reasons, their
 * labels and the curator's notes. Each read has a fixed number of statements whatever the size of the group.
 */
@Service
public class CuratorGradesService {

    private final CuratorAccess access;
    private final GradeSummaries grades;
    private final ContingentQueries contingent;
    private final JournalQueries journal;
    private final CuratorExcuseRepository excuses;
    private final JournalStudentLabels labels;
    private final CuratorNoteRepository notes;
    private final Clock clock;

    CuratorGradesService(CuratorAccess access, GradeSummaries grades, ContingentQueries contingent,
                         JournalQueries journal, CuratorExcuseRepository excuses, JournalStudentLabels labels,
                         CuratorNoteRepository notes, Clock clock) {
        this.access = access;
        this.grades = grades;
        this.contingent = contingent;
        this.journal = journal;
        this.excuses = excuses;
        this.labels = labels;
        this.notes = notes;
        this.clock = clock;
    }

    /**
     * Students × gradebooks of the semester, in roster order and by discipline short name. Five statements (the
     * group with the semester and rules, the roster, the gradebooks, the aggregates, the discipline names), six when
     * a gradebook needs the rating conversion table.
     */
    @Transactional(readOnly = true)
    public CuratorReadService.Etagged<GroupGradesDto> grades(UUID groupId, UUID semesterId, CurrentUser user) {
        GroupContext context = access.groupContext(groupId, semesterId, user);
        SemesterRef semester = context.semester();
        LocalDate asOf = CuratorReadService.asOf(semester, LocalDate.now(clock));
        List<GroupMember> members = contingent.members(groupId, semester.startsOn(), semester.endsOn());
        Map<UUID, StudentRef> roster = RiskService.roster(members);
        Set<UUID> active = RiskService.activeOn(members, asOf);
        GradeSummaries.Summary summary = grades.of(groupId, semester.id(), true);
        List<GradeDisciplineDto> disciplines = summary.disciplines();

        List<GradesRowDto> rows = new ArrayList<>(roster.size());
        List<List<BigDecimal>> columnAverages = new ArrayList<>();
        disciplines.forEach(d -> columnAverages.add(new ArrayList<>()));
        List<BigDecimal> rowAverages = new ArrayList<>();
        for (StudentRef student : roster.values()) {
            Map<UUID, GradeAggregate> own = summary.of(student.id());
            List<GradeCellDto> cells = new ArrayList<>(disciplines.size());
            List<BigDecimal> fives = new ArrayList<>();
            int twos = 0;
            int notCertified = 0;
            for (int i = 0; i < disciplines.size(); i++) {
                GradeAggregate aggregate = own.get(disciplines.get(i).gradebookId());
                GradeCellDto cell = summary.cell(aggregate);
                cells.add(cell);
                if (cell != null) {
                    columnAverages.get(i).add(cell.average());
                    fives.add(cell.averageFive());
                    twos += cell.twos();
                    notCertified += cell.notCertified();
                }
            }
            BigDecimal averageFive = GradeSummaries.mean(fives);
            rowAverages.add(averageFive);
            rows.add(new GradesRowDto(CuratorReadService.student(student), active.contains(student.id()),
                    java.util.Collections.unmodifiableList(cells), averageFive, twos, notCertified));
        }
        List<BigDecimal> disciplineAverages = columnAverages.stream().map(GradeSummaries::mean).toList();
        GroupGradesDto body = new GroupGradesDto(CuratorReadService.group(context.group()),
                CuratorReadService.semester(semester), asOf, disciplines, List.copyOf(rows),
                java.util.Collections.unmodifiableList(new ArrayList<>(disciplineAverages)),
                GradeSummaries.mean(rowAverages));
        return CuratorReadService.Etagged.of(body);
    }

    /**
     * The student card in the student's latest group of the semester the caller may open (404 otherwise, as for an
     * unknown id). Absences cover the student's whole semester in every group (DEC-20); grades, labels and notes are
     * those of that group.
     */
    @Transactional(readOnly = true)
    public StudentCardDto card(UUID studentId, UUID semesterId, CurrentUser user) {
        CuratorAccess.Context context = access.context(semesterId);
        SemesterRef semester = context.semester();
        CuratorRules rules = context.rules();
        GroupAccess group = access.studentGroup(studentId, semester.startsOn(), semester.endsOn(), user);
        StudentRef student = contingent.studentRefs(List.of(studentId)).get(studentId);
        if (student == null) {
            throw CuratorProblems.studentNotFound();
        }
        LocalDate asOf = CuratorReadService.asOf(semester, LocalDate.now(clock));

        List<StudentAbsence> absences = journal.studentAbsences(studentId, semester.startsOn(), asOf);
        List<Counted> counted = absences.isEmpty() ? List.of() : AttendanceTally.classify(absences,
                excuses.findOverlapping(List.of(studentId), semester.startsOn(), semester.endsOn()).stream()
                        .map(CuratorExcuse::range).toList());
        Hours whole = AttendanceTally.sum(counted.stream().map(Counted::hours).toList());
        List<Hours> months = List.copyOf(AttendanceTally.byStudentAndMonth(counted)
                .getOrDefault(studentId, Map.of()).values());
        int measured = AttendanceTally.measured(rules, whole, months);
        var level = AttendanceTally.level(rules, whole, months);

        GradeSummaries.Summary summary = grades.of(group.id(), semester.id(), true);
        Map<UUID, GradeAggregate> own = summary.of(studentId);
        List<CardGradeDto> gradeRows = summary.disciplines().stream()
                .map(d -> new CardGradeDto(d, summary.cell(own.get(d.gradebookId())))).toList();
        List<RiskRules.Reason> reasons = RiskRules.evaluate(rules,
                new RiskRules.Input(summary.riskInput(studentId), level, measured, null));

        List<StudentLabelDto> labelRows = labels.ofStudents(group.id(), List.of(studentId), semester.startsOn(),
                        semester.endsOn()).stream()
                .map(label -> GroupLabelService.dto(label, student,
                        label.disciplineId() == null ? null : summary.discipline(label.disciplineId())))
                .toList();
        List<NoteDto> noteRows = notes.findInGroup(group.id(), List.of(studentId)).stream()
                .map(note -> NoteService.dto(note, user)).toList();

        return new StudentCardDto(CuratorReadService.student(student), CuratorReadService.group(group),
                CuratorReadService.semester(semester), asOf, CuratorReadService.thresholds(rules),
                new AttendanceSummaryDto(HoursDto.of(whole), measured, level), gradeRows,
                new RiskSummaryDto(!reasons.isEmpty(), RiskService.reasons(reasons, summary), RiskService.DEBTS_KNOWN),
                labelRows, noteRows);
    }
}
