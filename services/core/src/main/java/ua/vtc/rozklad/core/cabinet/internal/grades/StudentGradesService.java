package ua.vtc.rozklad.core.cabinet.internal.grades;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.Clock;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.stream.Collectors;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import ua.vtc.rozklad.core.calendar.CalendarQueries;
import ua.vtc.rozklad.core.calendar.SemesterInfo;
import ua.vtc.rozklad.core.cabinet.internal.grades.GradesDtos.BreakdownDto;
import ua.vtc.rozklad.core.cabinet.internal.grades.GradesDtos.ColumnDto;
import ua.vtc.rozklad.core.cabinet.internal.grades.GradesDtos.ControlPeriodDto;
import ua.vtc.rozklad.core.cabinet.internal.grades.GradesDtos.DisciplineDto;
import ua.vtc.rozklad.core.cabinet.internal.grades.GradesDtos.DisciplineGradesDto;
import ua.vtc.rozklad.core.cabinet.internal.grades.GradesDtos.ExplainDto;
import ua.vtc.rozklad.core.cabinet.internal.grades.GradesDtos.GradebookGradesDto;
import ua.vtc.rozklad.core.cabinet.internal.grades.GradesDtos.GradesDto;
import ua.vtc.rozklad.core.cabinet.internal.grades.GradesDtos.GroupDto;
import ua.vtc.rozklad.core.cabinet.internal.grades.GradesDtos.LabelDto;
import ua.vtc.rozklad.core.cabinet.internal.grades.GradesDtos.MarkDto;
import ua.vtc.rozklad.core.cabinet.internal.grades.GradesDtos.ScaleDto;
import ua.vtc.rozklad.core.cabinet.internal.grades.GradesDtos.SemesterDto;
import ua.vtc.rozklad.core.cabinet.internal.grades.GradesDtos.SourceDto;
import ua.vtc.rozklad.core.cabinet.internal.grades.GradesDtos.StudentLabelDto;
import ua.vtc.rozklad.core.cabinet.internal.grades.GradesDtos.SummaryDto;
import ua.vtc.rozklad.core.catalog.CatalogQueries;
import ua.vtc.rozklad.core.catalog.DisciplineRef;
import ua.vtc.rozklad.core.catalog.GroupRef;
import ua.vtc.rozklad.core.catalog.UkrainianOrder;
import ua.vtc.rozklad.core.contingent.CurrentStudent;
import ua.vtc.rozklad.core.journal.GradeAverages;
import ua.vtc.rozklad.core.journal.StudentColumnExplanation;
import ua.vtc.rozklad.core.journal.StudentColumnExplanation.ControlPeriodBreakdown;
import ua.vtc.rozklad.core.journal.StudentControlPeriod;
import ua.vtc.rozklad.core.journal.StudentGradebook;
import ua.vtc.rozklad.core.journal.StudentGradebookEntries;
import ua.vtc.rozklad.core.journal.StudentJournalQueries;
import ua.vtc.rozklad.core.shared.time.TimeConfig;

/**
 * The signed-in student's own grades (S-05): the semester's disciplines with averages and control periods (КП), one
 * discipline's columns and cells, and «як вийшла оцінка» for a column. Everything is read through
 * {@link StudentJournalQueries} for the student {@link CurrentStudent} names, so other students and hidden comments
 * and labels never reach these bodies; a gradebook or a column that is not the student's is 404.
 */
@Service
@Transactional(readOnly = true)
public class StudentGradesService {

    private final CurrentStudent currentStudent;
    private final StudentJournalQueries journal;
    private final CalendarQueries calendar;
    private final CatalogQueries catalog;
    private final Clock clock;

    StudentGradesService(CurrentStudent currentStudent, StudentJournalQueries journal, CalendarQueries calendar,
                         CatalogQueries catalog, Clock clock) {
        this.currentStudent = currentStudent;
        this.journal = journal;
        this.calendar = calendar;
        this.catalog = catalog;
        this.clock = clock;
    }

    /**
     * {@code GET /api/student/me/grades?semesterId}: six statements whatever the size of the journal (the student,
     * the semester, two of the journal, the disciplines, the groups).
     *
     * @throws ua.vtc.rozklad.core.shared.error.NotFoundException an unknown semester
     * @throws ua.vtc.rozklad.core.shared.error.BusinessRuleException 422 {@code CABINET_NO_SEMESTER}
     */
    public GradesDto grades(UUID semesterId) {
        UUID studentId = currentStudent.requireStudentId();
        SemesterInfo semester = semester(calendar, semesterId);
        List<StudentGradebook> books = journal.studentGradebooks(studentId, semester.id());
        Map<UUID, DisciplineRef> disciplines = books.isEmpty() ? Map.of()
                : catalog.disciplineRefs(books.stream().map(book -> book.gradebook().disciplineId()).distinct()
                .toList());
        Map<UUID, GroupRef> groups = books.isEmpty() ? Map.of()
                : catalog.groupRefs(books.stream().map(book -> book.gradebook().groupId()).distinct().toList());
        List<DisciplineGradesDto> items = new ArrayList<>(books.size());
        for (StudentGradebook book : books) {
            items.add(new DisciplineGradesDto(book.gradebook().id(),
                    DisciplineDto.of(book.gradebook().disciplineId(), disciplines.get(book.gradebook().disciplineId())),
                    GroupDto.of(book.gradebook().groupId(), groups.get(book.gradebook().groupId())),
                    ScaleDto.of(book.gradebook().gradeScale()), book.memberFrom(), book.memberTo(),
                    new SummaryDto(book.average(), book.gradedCount(), book.twos(), book.notCertified(),
                            book.lastControlPeriod()),
                    book.controlPeriods().stream().map(ControlPeriodDto::of).toList()));
        }
        items.sort(Comparator.comparing((DisciplineGradesDto item) -> item.discipline().name(), UkrainianOrder.NATURAL)
                .thenComparing(DisciplineGradesDto::memberFrom)
                .thenComparing(DisciplineGradesDto::gradebookId));
        return new GradesDto(SemesterDto.of(semester), asOf(semester, today(clock)), List.copyOf(items));
    }

    /**
     * {@code GET /api/student/me/grades/{gradebookId}}: five statements (the student, three of the journal, the
     * discipline).
     *
     * @throws ua.vtc.rozklad.core.shared.error.NotFoundException the gradebook is not the student's
     */
    public GradebookGradesDto gradebook(UUID gradebookId) {
        UUID studentId = currentStudent.requireStudentId();
        StudentGradebookEntries entries = journal.studentEntries(studentId, gradebookId)
                .orElseThrow(CabinetProblems::gradebookNotFound);
        UUID disciplineId = entries.gradebook().disciplineId();
        DisciplineRef discipline = catalog.disciplineRefs(List.of(disciplineId)).get(disciplineId);
        Map<UUID, StudentGradebookEntries.Cell> cells = new HashMap<>();
        entries.cells().forEach(cell -> cells.put(cell.columnId(), cell));
        Map<UUID, StudentControlPeriod> periods = entries.controlPeriods().stream()
                .collect(Collectors.toMap(StudentControlPeriod::columnId, period -> period));
        List<ColumnDto> columns = entries.columns().stream()
                .map(column -> ColumnDto.of(column, cells.get(column.id()), periods.get(column.id()))).toList();
        return new GradebookGradesDto(entries.gradebook().id(), entries.gradebook().semesterId(),
                DisciplineDto.of(disciplineId, discipline), entries.gradebook().groupId(),
                ScaleDto.of(entries.gradebook().gradeScale()), summary(entries.summary()), columns,
                entries.marks().stream().map(MarkDto::of).toList(),
                entries.labels().stream().map(LabelDto::of).toList(),
                entries.studentLabels().stream().map(StudentLabelDto::of).toList());
    }

    /**
     * {@code GET /api/student/me/grades/{gradebookId}/columns/{columnId}/explain}: three statements (the student, two
     * of the journal).
     *
     * @throws ua.vtc.rozklad.core.shared.error.NotFoundException the gradebook or the column is not the student's
     */
    public ExplainDto explain(UUID gradebookId, UUID columnId) {
        UUID studentId = currentStudent.requireStudentId();
        StudentColumnExplanation explanation = journal.explain(studentId, gradebookId, columnId)
                .orElseThrow(CabinetProblems::columnNotFound);
        BreakdownDto breakdown = breakdown(explanation.controlPeriod());
        StudentControlPeriod period = explanation.controlPeriod() == null ? null
                : new StudentControlPeriod(columnId, explanation.controlPeriod().number(),
                explanation.controlPeriod().startsOn(), explanation.controlPeriod().endsOn(),
                explanation.controlPeriod().value(), explanation.controlPeriod().status(),
                explanation.controlPeriod().detached());
        return new ExplainDto(gradebookId, ScaleDto.of(explanation.gradebook().gradeScale()),
                ColumnDto.of(explanation.column(), explanation.cell(), period),
                explanation.mark() == null ? null : MarkDto.of(explanation.mark()), explanation.counting(),
                explanation.countedValue(), breakdown);
    }

    /** The semester asked for, otherwise the active one. */
    static SemesterInfo semester(CalendarQueries calendar, UUID semesterId) {
        if (semesterId != null) {
            return calendar.semester(semesterId).orElseThrow(CabinetProblems::semesterNotFound);
        }
        return calendar.activeSemester().orElseThrow(CabinetProblems::noSemester);
    }

    /** Today clamped into the semester. */
    static LocalDate asOf(SemesterInfo semester, LocalDate today) {
        if (today.isBefore(semester.startsOn())) {
            return semester.startsOn();
        }
        return today.isAfter(semester.endsOn()) ? semester.endsOn() : today;
    }

    static LocalDate today(Clock clock) {
        return clock.instant().atZone(TimeConfig.KYIV).toLocalDate();
    }

    private static SummaryDto summary(GradeAverages.Summary summary) {
        return new SummaryDto(summary.average(), summary.gradedCount(), summary.twos(), summary.notCertified(),
                summary.lastControlPeriod());
    }

    private static BreakdownDto breakdown(ControlPeriodBreakdown breakdown) {
        if (breakdown == null) {
            return null;
        }
        return new BreakdownDto(breakdown.number(), ControlPeriodDto.title(breakdown.number()), breakdown.startsOn(),
                breakdown.endsOn(), breakdown.detached(), breakdown.mode(),
                breakdown.includeKinds().stream().sorted().toList(), breakdown.rounding(), breakdown.decimals(),
                breakdown.minGrades(), breakdown.status(), breakdown.value(), breakdown.computed(),
                breakdown.average(), breakdown.overridden(), breakdown.overrideReason(), formula(breakdown),
                breakdown.used().stream().map(SourceDto::of).toList(),
                breakdown.skipped().stream().map(SourceDto::of).toList(),
                breakdown.excluded().stream().map(SourceDto::of).toList());
    }

    /**
     * «(5 + 4 + 3 + 4) / 4 = 4,00 → 4»: the counted values, the mean to two decimals and, when the КП has a computed
     * value, the rounded one; {@code null} without counted values.
     */
    static String formula(ControlPeriodBreakdown breakdown) {
        if (breakdown.used().isEmpty() || breakdown.average() == null) {
            return null;
        }
        String values = breakdown.used().stream().map(source -> number(source.value()))
                .collect(Collectors.joining(" + "));
        StringBuilder out = new StringBuilder("(").append(values).append(") / ").append(breakdown.used().size())
                .append(" = ").append(breakdown.average().setScale(2, RoundingMode.HALF_UP).toPlainString()
                        .replace('.', ','));
        if (breakdown.computed() != null) {
            out.append(" → ").append(number(breakdown.computed()));
        }
        return out.toString();
    }

    /** A number as people write it: no trailing zeros, a decimal comma. */
    static String number(BigDecimal value) {
        if (value == null) {
            return "—";
        }
        BigDecimal plain = value.stripTrailingZeros();
        if (plain.scale() < 0) {
            plain = plain.setScale(0, RoundingMode.UNNECESSARY);
        }
        return plain.toPlainString().replace('.', ',');
    }
}
