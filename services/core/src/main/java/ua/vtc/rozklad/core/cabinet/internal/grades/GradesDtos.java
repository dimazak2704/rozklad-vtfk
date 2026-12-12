package ua.vtc.rozklad.core.cabinet.internal.grades;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
import ua.vtc.rozklad.contracts.LessonKind;
import ua.vtc.rozklad.core.calendar.SemesterInfo;
import ua.vtc.rozklad.core.catalog.DisciplineRef;
import ua.vtc.rozklad.core.catalog.GroupRef;
import ua.vtc.rozklad.core.curator.ExcuseReason;
import ua.vtc.rozklad.core.journal.ColumnKind;
import ua.vtc.rozklad.core.journal.ControlPeriodStatus;
import ua.vtc.rozklad.core.journal.GradeScale;
import ua.vtc.rozklad.core.journal.LabelTarget;
import ua.vtc.rozklad.core.journal.MarkAverageMode;
import ua.vtc.rozklad.core.journal.StudentColumnExplanation;
import ua.vtc.rozklad.core.journal.StudentControlPeriod;
import ua.vtc.rozklad.core.journal.StudentGradebookEntries;

/**
 * JSON of the student's own grades and absences ({@code /api/student/me/grades/**}, {@code /api/student/me/absences};
 * S-05, S-06). Every body is about the signed-in student only: no other student, no teacher's private comment or
 * label (DEC-16), no person's name. Numbers are in the gradebook's scale; averages carry two decimals.
 */
public final class GradesDtos {

    private GradesDtos() {
    }

    /** The semester a read covers. */
    public record SemesterDto(UUID id, String name, LocalDate startsOn, LocalDate endsOn, boolean active) {

        static SemesterDto of(SemesterInfo semester) {
            return new SemesterDto(semester.id(), semester.name(), semester.startsOn(), semester.endsOn(),
                    semester.active());
        }
    }

    /** A discipline: its id, short and full name and colour token ({@code null} when unset). */
    public record DisciplineDto(UUID id, String shortName, String name, String color) {

        static DisciplineDto of(UUID id, DisciplineRef ref) {
            return ref == null ? new DisciplineDto(id, "—", "Дисципліна", null)
                    : new DisciplineDto(ref.id(), ref.shortName(), ref.name(), ref.color());
        }
    }

    /** A group the student was in. */
    public record GroupDto(UUID id, String code) {

        static GroupDto of(UUID id, GroupRef ref) {
            return new GroupDto(id, ref == null ? "—" : ref.code());
        }
    }

    /** The scale of a gradebook: its name and bounds and the highest unsatisfactory grade. */
    public record ScaleDto(GradeScale name, int min, int max, int unsatisfactoryMax) {

        static ScaleDto of(GradeScale scale) {
            return new ScaleDto(scale, scale.min(), scale.max(), scale.unsatisfactoryMax());
        }
    }

    /**
     * The student's value of a control period (КП) as the teacher's grid shows it.
     *
     * @param title    «КП1», «КП2», …
     * @param value    {@code null} with too few grades ({@code TOO_FEW_GRADES}: «н/а») or none ({@code NO_GRADES})
     */
    public record ControlPeriodDto(UUID columnId, int number, String title, LocalDate startsOn, LocalDate endsOn,
                                   BigDecimal value, ControlPeriodStatus status, boolean overridden,
                                   boolean detached) {

        static ControlPeriodDto of(StudentControlPeriod period) {
            return new ControlPeriodDto(period.columnId(), period.number(), title(period.number()),
                    period.startsOn(), period.endsOn(), period.value(), period.status(), period.overridden(),
                    period.detached());
        }

        static String title(int number) {
            return number > 0 ? "КП" + number : "КП";
        }
    }

    /** The student's row summary of one gradebook. */
    public record SummaryDto(BigDecimal average, int gradedCount, int twos, int notCertified,
                             BigDecimal lastControlPeriod) {
    }

    /** {@code GET /api/student/me/grades?semesterId}: every discipline of the semester, by name. */
    public record GradesDto(SemesterDto semester, LocalDate asOf, List<DisciplineGradesDto> disciplines) {
    }

    /**
     * One discipline of the semester.
     *
     * @param memberFrom the first day the student was in the gradebook's group (a transfer gives two gradebooks)
     */
    public record DisciplineGradesDto(UUID gradebookId, DisciplineDto discipline, GroupDto group, ScaleDto scale,
                                      LocalDate memberFrom, LocalDate memberTo, SummaryDto summary,
                                      List<ControlPeriodDto> controlPeriods) {
    }

    /**
     * {@code GET /api/student/me/grades/{gradebookId}}: the columns the student sees in grid order, each with the
     * student's own cell; marks and labels as legends.
     */
    public record GradebookGradesDto(UUID gradebookId, UUID semesterId, DisciplineDto discipline, UUID groupId,
                                     ScaleDto scale, SummaryDto summary, List<ColumnDto> columns, List<MarkDto> marks,
                                     List<LabelDto> labels, List<StudentLabelDto> studentLabels) {
    }

    /**
     * A column with the student's cell.
     *
     * @param cell          {@code null}: empty (or nothing in it the student may see)
     * @param controlPeriod the student's КП value ({@code KP} columns only)
     */
    public record ColumnDto(UUID id, ColumnKind kind, LocalDate date, Integer pair, int subgroupNumber,
                            LessonKind lessonKind, String title, String shortTitle, boolean countsInAverage,
                            UUID labelId, String topic, CellDto cell, ControlPeriodDto controlPeriod) {

        static ColumnDto of(StudentGradebookEntries.Column column, StudentGradebookEntries.Cell cell,
                            StudentControlPeriod period) {
            return new ColumnDto(column.id(), column.kind(), column.date(), column.pair(), column.subgroupNumber(),
                    column.lessonKind(), column.title(), column.shortTitle(), column.countsInAverage(),
                    column.labelId(), column.topic(), cell == null ? null : CellDto.of(cell),
                    period == null ? null : ControlPeriodDto.of(period));
        }
    }

    /** The student's cell: a comment only when the teacher made it public, a label only when visible to students. */
    public record CellDto(Integer grade, UUID markId, String comment, UUID labelId, Instant updatedAt) {

        static CellDto of(StudentGradebookEntries.Cell cell) {
            return new CellDto(cell.grade(), cell.markId(), cell.comment(), cell.labelId(), cell.updatedAt());
        }
    }

    /** A mark of the legend: code, meaning and how it counts in averages. */
    public record MarkDto(UUID id, String code, String meaning, boolean absence, boolean excused,
                          MarkAverageMode averageMode, BigDecimal numericValue, String colorToken) {

        static MarkDto of(StudentGradebookEntries.Mark mark) {
            return new MarkDto(mark.id(), mark.code(), mark.meaning(), mark.absence(), mark.excused(),
                    mark.averageMode(), mark.numericValue(), mark.colorToken());
        }
    }

    /** A label visible to students. */
    public record LabelDto(UUID id, LabelTarget target, String name, String meaning, String colorToken) {

        static LabelDto of(StudentGradebookEntries.Label label) {
            return new LabelDto(label.id(), label.target(), label.name(), label.meaning(), label.colorToken());
        }
    }

    /** A visible label put on the student; {@code validTo} {@code null}: open. */
    public record StudentLabelDto(UUID labelId, LocalDate validFrom, LocalDate validTo) {

        static StudentLabelDto of(StudentGradebookEntries.StudentLabel label) {
            return new StudentLabelDto(label.labelId(), label.validFrom(), label.validTo());
        }
    }

    /**
     * {@code GET /api/student/me/grades/{gradebookId}/columns/{columnId}/explain}: «як вийшла оцінка».
     *
     * @param counting      how the cell enters the semester average
     * @param countedValue  what it adds ({@code COUNTED} only)
     * @param controlPeriod the КП computation ({@code CONTROL_PERIOD} columns only)
     */
    public record ExplainDto(UUID gradebookId, ScaleDto scale, ColumnDto column, MarkDto mark,
                             StudentColumnExplanation.Counting counting, BigDecimal countedValue,
                             BreakdownDto controlPeriod) {
    }

    /**
     * A КП computation.
     *
     * @param formula «(5 + 4 + 3 + 4) / 4 = 4,00 → 4»: the counted values, their mean and the rounded value
     *                ({@code null} without counted values)
     */
    public record BreakdownDto(int number, String title, LocalDate startsOn, LocalDate endsOn, boolean detached,
                               StudentColumnExplanation.SourceMode mode, List<ColumnKind> includeKinds,
                               StudentColumnExplanation.Rounding rounding, int decimals, int minGrades,
                               ControlPeriodStatus status, BigDecimal value, BigDecimal computed, BigDecimal average,
                               boolean overridden, String overrideReason, String formula, List<SourceDto> used,
                               List<SourceDto> skipped, List<SourceDto> excluded) {
    }

    /** A column in a КП computation with the student's cell in it. */
    public record SourceDto(UUID columnId, ColumnKind kind, LocalDate date, Integer pair, LessonKind lessonKind,
                            String title, String shortTitle, Integer grade, UUID markId, BigDecimal value,
                            StudentColumnExplanation.SourceNote note) {

        static SourceDto of(StudentColumnExplanation.Source source) {
            return new SourceDto(source.columnId(), source.kind(), source.date(), source.pair(),
                    source.lessonKind(), source.title(), source.shortTitle(), source.grade(), source.markId(),
                    source.value(), source.note());
        }
    }

    /**
     * {@code GET /api/student/me/absences?semesterId}: the student's absences in hours from the semester start to
     * {@code asOf} (today, clamped into the semester). An absence is excused by its mark or by a curator's excuse
     * covering its date (DEC-14).
     */
    public record AbsencesDto(SemesterDto semester, LocalDate asOf, HoursDto total,
                              List<DisciplineAbsencesDto> byDiscipline, List<MonthAbsencesDto> byMonth,
                              List<AbsenceDto> items, List<ExcuseDto> excuses) {
    }

    /** Hours and pairs, split into excused and unexcused. */
    public record HoursDto(int hours, int excusedHours, int unexcusedHours, int pairs) {
    }

    /** One discipline's hours (most missed first). */
    public record DisciplineAbsencesDto(DisciplineDto discipline, HoursDto hours) {
    }

    /** One month's hours ({@code month} = «2026-10»), in calendar order. */
    public record MonthAbsencesDto(String month, HoursDto hours) {
    }

    /**
     * One missed pair, newest first.
     *
     * @param excusedBy {@code MARK} (an excused mark), {@code EXCUSE} (a curator's excuse), {@code null}: unexcused
     */
    public record AbsenceDto(LocalDate date, int pair, UUID disciplineId, int hours, boolean excused,
                             ExcusedBy excusedBy) {
    }

    /** Why an absence is excused. */
    public enum ExcusedBy {
        MARK,
        EXCUSE
    }

    /** A curator's excuse of the student that shares a day with the semester up to {@code asOf} (never its note). */
    public record ExcuseDto(LocalDate from, LocalDate to, ExcuseReason reason) {
    }
}
