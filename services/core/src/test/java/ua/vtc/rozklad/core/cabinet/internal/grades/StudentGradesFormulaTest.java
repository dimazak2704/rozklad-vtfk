package ua.vtc.rozklad.core.cabinet.internal.grades;

import static org.assertj.core.api.Assertions.assertThat;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import ua.vtc.rozklad.core.calendar.SemesterInfo;
import ua.vtc.rozklad.core.journal.ColumnKind;
import ua.vtc.rozklad.core.journal.ControlPeriodStatus;
import ua.vtc.rozklad.core.journal.StudentAbsence;
import ua.vtc.rozklad.core.journal.StudentColumnExplanation.ControlPeriodBreakdown;
import ua.vtc.rozklad.core.journal.StudentColumnExplanation.Rounding;
import ua.vtc.rozklad.core.journal.StudentColumnExplanation.Source;
import ua.vtc.rozklad.core.journal.StudentColumnExplanation.SourceMode;
import ua.vtc.rozklad.core.curator.ExcuseRange;
import ua.vtc.rozklad.core.curator.ExcuseReason;

/** The КП formula the student reads, the clamped «as of» date and which rule excuses an absence. */
class StudentGradesFormulaTest {

    private static final LocalDate DAY = LocalDate.of(2026, 10, 5);

    @Test
    void theFormulaListsTheCountedValuesTheMeanAndTheRoundedValue() {
        assertThat(StudentGradesService.formula(breakdown(List.of("5", "4", "3", "4"), "4.00", "4")))
                .isEqualTo("(5 + 4 + 3 + 4) / 4 = 4,00 → 4");
        assertThat(StudentGradesService.formula(breakdown(List.of("5", "3.5"), "4.25", "4.3")))
                .isEqualTo("(5 + 3,5) / 2 = 4,25 → 4,3");
    }

    @Test
    void tooFewGradesShowTheMeanWithoutARoundedValueAndNothingCountedHasNoFormula() {
        assertThat(StudentGradesService.formula(breakdown(List.of("5"), "5.00", null))).isEqualTo("(5) / 1 = 5,00");
        assertThat(StudentGradesService.formula(breakdown(List.of(), null, null))).isNull();
    }

    @Test
    void numbersDropTrailingZerosAndUseADecimalComma() {
        assertThat(StudentGradesService.number(new BigDecimal("10.0"))).isEqualTo("10");
        assertThat(StudentGradesService.number(new BigDecimal("1E+2"))).isEqualTo("100");
        assertThat(StudentGradesService.number(new BigDecimal("4.50"))).isEqualTo("4,5");
        assertThat(StudentGradesService.number(null)).isEqualTo("—");
    }

    @Test
    void asOfIsTodayClampedIntoTheSemester() {
        SemesterInfo semester = new SemesterInfo(UUID.randomUUID(), "I семестр", 1, "2026/2027",
                LocalDate.of(2026, 9, 1), LocalDate.of(2026, 12, 30), null, null, 17, null, true);

        assertThat(StudentGradesService.asOf(semester, LocalDate.of(2026, 8, 20))).isEqualTo(semester.startsOn());
        assertThat(StudentGradesService.asOf(semester, DAY)).isEqualTo(DAY);
        assertThat(StudentGradesService.asOf(semester, LocalDate.of(2027, 1, 10))).isEqualTo(semester.endsOn());
    }

    @Test
    void anExcusedMarkWinsThenAnExcuseOfThisStudentCoveringTheDate() {
        UUID me = UUID.randomUUID();
        UUID other = UUID.randomUUID();
        ExcuseRange mine = new ExcuseRange(UUID.randomUUID(), me, UUID.randomUUID(), DAY, DAY, ExcuseReason.MEDICAL);
        ExcuseRange theirs = new ExcuseRange(UUID.randomUUID(), other, UUID.randomUUID(), DAY.plusDays(1),
                DAY.plusDays(1), ExcuseReason.MEDICAL);

        assertThat(StudentAbsencesService.excusedBy(absence(me, DAY, true), List.of(), me))
                .isEqualTo(GradesDtos.ExcusedBy.MARK);
        assertThat(StudentAbsencesService.excusedBy(absence(me, DAY, false), List.of(mine, theirs), me))
                .isEqualTo(GradesDtos.ExcusedBy.EXCUSE);
        assertThat(StudentAbsencesService.excusedBy(absence(me, DAY.plusDays(1), false), List.of(mine, theirs), me))
                .isNull();
    }

    private static StudentAbsence absence(UUID student, LocalDate date, boolean excused) {
        return new StudentAbsence(student, date, 1, UUID.randomUUID(), 2, excused);
    }

    private static ControlPeriodBreakdown breakdown(List<String> values, String average, String computed) {
        List<Source> used = values.stream().map(value -> new Source(UUID.randomUUID(), ColumnKind.LESSON, DAY, 1,
                null, null, null, null, null, new BigDecimal(value), null)).toList();
        return new ControlPeriodBreakdown(1, DAY, DAY, false, SourceMode.PERIOD_AUTO, Set.of(ColumnKind.LESSON),
                Rounding.HALF_UP, 0, 1, computed == null ? ControlPeriodStatus.TOO_FEW_GRADES
                : ControlPeriodStatus.COMPUTED, computed == null ? null : new BigDecimal(computed),
                computed == null ? null : new BigDecimal(computed), average == null ? null : new BigDecimal(average),
                null, used, List.of(), List.of());
    }
}
