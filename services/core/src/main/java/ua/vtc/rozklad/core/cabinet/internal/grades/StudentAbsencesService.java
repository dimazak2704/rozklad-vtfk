package ua.vtc.rozklad.core.cabinet.internal.grades;

import java.time.Clock;
import java.time.LocalDate;
import java.time.YearMonth;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.UUID;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import ua.vtc.rozklad.core.calendar.CalendarQueries;
import ua.vtc.rozklad.core.calendar.SemesterInfo;
import ua.vtc.rozklad.core.cabinet.internal.grades.GradesDtos.AbsenceDto;
import ua.vtc.rozklad.core.cabinet.internal.grades.GradesDtos.AbsencesDto;
import ua.vtc.rozklad.core.cabinet.internal.grades.GradesDtos.DisciplineAbsencesDto;
import ua.vtc.rozklad.core.cabinet.internal.grades.GradesDtos.DisciplineDto;
import ua.vtc.rozklad.core.cabinet.internal.grades.GradesDtos.ExcuseDto;
import ua.vtc.rozklad.core.cabinet.internal.grades.GradesDtos.ExcusedBy;
import ua.vtc.rozklad.core.cabinet.internal.grades.GradesDtos.HoursDto;
import ua.vtc.rozklad.core.cabinet.internal.grades.GradesDtos.MonthAbsencesDto;
import ua.vtc.rozklad.core.cabinet.internal.grades.GradesDtos.SemesterDto;
import ua.vtc.rozklad.core.catalog.CatalogQueries;
import ua.vtc.rozklad.core.catalog.DisciplineRef;
import ua.vtc.rozklad.core.catalog.UkrainianOrder;
import ua.vtc.rozklad.core.contingent.CurrentStudent;
import ua.vtc.rozklad.core.curator.CuratorQueries;
import ua.vtc.rozklad.core.curator.ExcuseRange;
import ua.vtc.rozklad.core.journal.StudentAbsence;
import ua.vtc.rozklad.core.journal.StudentAttendance;
import ua.vtc.rozklad.core.journal.StudentJournalQueries;

/**
 * The signed-in student's absences in hours (S-06): from the semester start to today, split into excused and
 * unexcused the way the curator counts them (DEC-14: an excused mark, or a curator's excuse covering the date; an
 * excuse follows the student across groups, DEC-20), by discipline, by month and pair by pair. The excuse's note is
 * never read.
 */
@Service
@Transactional(readOnly = true)
public class StudentAbsencesService {

    private final CurrentStudent currentStudent;
    private final StudentJournalQueries journal;
    private final CuratorQueries curator;
    private final CalendarQueries calendar;
    private final CatalogQueries catalog;
    private final Clock clock;

    StudentAbsencesService(CurrentStudent currentStudent, StudentJournalQueries journal, CuratorQueries curator,
                           CalendarQueries calendar, CatalogQueries catalog, Clock clock) {
        this.currentStudent = currentStudent;
        this.journal = journal;
        this.curator = curator;
        this.calendar = calendar;
        this.catalog = catalog;
        this.clock = clock;
    }

    /**
     * {@code GET /api/student/me/absences?semesterId}: three statements without absences (the student, the semester,
     * the absences); with absences also the hours per pair, the groups, the excuses and the disciplines.
     *
     * @throws ua.vtc.rozklad.core.shared.error.NotFoundException an unknown semester
     * @throws ua.vtc.rozklad.core.shared.error.BusinessRuleException 422 {@code CABINET_NO_SEMESTER}
     */
    public AbsencesDto absences(UUID semesterId) {
        UUID studentId = currentStudent.requireStudentId();
        SemesterInfo semester = StudentGradesService.semester(calendar, semesterId);
        LocalDate today = StudentGradesService.today(clock);
        LocalDate asOf = StudentGradesService.asOf(semester, today);
        if (today.isBefore(semester.startsOn())) {
            return new AbsencesDto(SemesterDto.of(semester), asOf, new HoursDto(0, 0, 0, 0), List.of(), List.of(),
                    List.of(), List.of());
        }
        StudentAttendance attendance = journal.studentAttendance(studentId, semester.startsOn(), asOf);
        if (attendance.absences().isEmpty()) {
            return new AbsencesDto(SemesterDto.of(semester), asOf, new HoursDto(0, 0, 0, 0), List.of(), List.of(),
                    List.of(), List.of());
        }
        List<ExcuseRange> excuses = attendance.groupIds().isEmpty() ? List.of()
                : curator.excuseRanges(attendance.groupIds().getFirst(), semester.startsOn(), asOf).stream()
                .filter(range -> range.studentId().equals(studentId)).toList();
        Map<UUID, DisciplineRef> disciplines = catalog.disciplineRefs(attendance.absences().stream()
                .map(StudentAbsence::disciplineId).distinct().toList());

        List<AbsenceDto> items = new ArrayList<>();
        Map<UUID, Tally> byDiscipline = new LinkedHashMap<>();
        Map<YearMonth, Tally> byMonth = new TreeMap<>();
        Tally total = new Tally();
        for (StudentAbsence absence : attendance.absences()) {
            ExcusedBy excusedBy = excusedBy(absence, excuses, studentId);
            items.add(new AbsenceDto(absence.date(), absence.pair(), absence.disciplineId(), absence.hours(),
                    excusedBy != null, excusedBy));
            total.add(absence.hours(), excusedBy != null);
            byDiscipline.computeIfAbsent(absence.disciplineId(), id -> new Tally()).add(absence.hours(),
                    excusedBy != null);
            byMonth.computeIfAbsent(YearMonth.from(absence.date()), month -> new Tally()).add(absence.hours(),
                    excusedBy != null);
        }
        items.sort(Comparator.comparing(AbsenceDto::date).thenComparingInt(AbsenceDto::pair).reversed());
        List<DisciplineAbsencesDto> disciplineRows = new ArrayList<>();
        byDiscipline.forEach((id, tally) -> disciplineRows.add(new DisciplineAbsencesDto(
                DisciplineDto.of(id, disciplines.get(id)), tally.dto())));
        disciplineRows.sort(Comparator.comparingInt((DisciplineAbsencesDto row) -> row.hours().hours()).reversed()
                .thenComparing(row -> row.discipline().name(), UkrainianOrder.NATURAL));
        List<MonthAbsencesDto> monthRows = new ArrayList<>();
        byMonth.forEach((month, tally) -> monthRows.add(new MonthAbsencesDto(month.toString(), tally.dto())));
        List<ExcuseDto> excuseRows = excuses.stream()
                .sorted(Comparator.comparing(ExcuseRange::from))
                .map(range -> new ExcuseDto(range.from(), range.to(), range.reason())).toList();
        return new AbsencesDto(SemesterDto.of(semester), asOf, total.dto(), List.copyOf(disciplineRows),
                List.copyOf(monthRows), List.copyOf(items), excuseRows);
    }

    /** An excused mark first; otherwise an excuse of the student covering the date; {@code null}: unexcused. */
    static ExcusedBy excusedBy(StudentAbsence absence, List<ExcuseRange> excuses, UUID studentId) {
        if (absence.excused()) {
            return ExcusedBy.MARK;
        }
        return excuses.stream().anyMatch(range -> range.covers(studentId, absence.date())) ? ExcusedBy.EXCUSE : null;
    }

    /** Hours and pairs of a slice. */
    private static final class Tally {

        private int hours;
        private int excused;
        private int pairs;

        void add(int pairHours, boolean isExcused) {
            hours += pairHours;
            pairs++;
            if (isExcused) {
                excused += pairHours;
            }
        }

        HoursDto dto() {
            return new HoursDto(hours, excused, hours - excused, pairs);
        }
    }
}
