package ua.vtc.rozklad.core.curator.internal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.assertj.core.api.Assertions.tuple;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.YearMonth;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import ua.vtc.rozklad.core.curator.AbsenceLevel;
import ua.vtc.rozklad.core.curator.CuratorRules;
import ua.vtc.rozklad.core.curator.ExcuseRange;
import ua.vtc.rozklad.core.curator.ExcuseReason;
import ua.vtc.rozklad.core.curator.RiskParameters;
import ua.vtc.rozklad.core.curator.ThresholdScope;
import ua.vtc.rozklad.core.curator.internal.AttendanceTally.ExcusedBy;
import ua.vtc.rozklad.core.curator.internal.AttendanceTally.Hours;
import ua.vtc.rozklad.core.curator.internal.CuratorAccess.SemesterRef;
import ua.vtc.rozklad.core.journal.StudentAbsence;

/** DEC-14 (mark flag or excuse), sums by student, month and discipline, and the threshold levels at the edges. */
class AttendanceTallyTest {

    private static final UUID ANNA = UUID.fromString("00000000-0000-4000-8000-000000000001");
    private static final UUID BOHDAN = UUID.fromString("00000000-0000-4000-8000-000000000002");
    private static final UUID STP = UUID.fromString("00000000-0000-4000-8000-0000000000d1");
    private static final UUID NDKS = UUID.fromString("00000000-0000-4000-8000-0000000000d2");
    private static final UUID GROUP = UUID.fromString("00000000-0000-4000-8000-0000000000a1");
    private static final RiskParameters RISK = new RiskParameters(2, 1, new BigDecimal("3.00"), AbsenceLevel.WARN, 1);

    @Test
    void anExcuseCoversItsDatesInclusiveForItsStudentOnly() {
        ExcuseRange excuse = new ExcuseRange(UUID.randomUUID(), ANNA, GROUP, day(10, 5), day(10, 7),
                ExcuseReason.MEDICAL);
        List<StudentAbsence> absences = List.of(
                absence(ANNA, day(10, 4), 1, STP, false),   // the day before
                absence(ANNA, day(10, 5), 1, STP, false),   // first day
                absence(ANNA, day(10, 7), 2, NDKS, false),  // last day
                absence(ANNA, day(10, 8), 1, STP, false),   // the day after
                absence(BOHDAN, day(10, 6), 1, STP, false), // another student inside the range
                absence(BOHDAN, day(10, 9), 3, STP, true)); // the mark's own flag

        List<AttendanceTally.Counted> counted = AttendanceTally.classify(absences, List.of(excuse));

        assertThat(counted).extracting(c -> c.absence().date(), AttendanceTally.Counted::excusedBy,
                        AttendanceTally.Counted::excuseId)
                .containsExactly(
                        tuple(day(10, 4), null, null),
                        tuple(day(10, 5), ExcusedBy.EXCUSE, excuse.id()),
                        tuple(day(10, 7), ExcusedBy.EXCUSE, excuse.id()),
                        tuple(day(10, 8), null, null),
                        tuple(day(10, 6), null, null),
                        tuple(day(10, 9), ExcusedBy.MARK, null));
        assertThat(CuratorReadService.coveredHours(counted)).containsExactly(Map.entry(excuse.id(), 4));
    }

    @Test
    void theMarksFlagWinsOverAnExcuse() {
        ExcuseRange excuse = new ExcuseRange(UUID.randomUUID(), ANNA, GROUP, day(10, 1), day(10, 31),
                ExcuseReason.FAMILY);
        List<AttendanceTally.Counted> counted = AttendanceTally.classify(
                List.of(absence(ANNA, day(10, 2), 1, STP, true)), List.of(excuse));
        assertThat(counted).singleElement().extracting(AttendanceTally.Counted::excusedBy).isEqualTo(ExcusedBy.MARK);
        assertThat(CuratorReadService.coveredHours(counted)).isEmpty();
    }

    @Test
    void sumsByStudentMonthAndDiscipline() {
        ExcuseRange excuse = new ExcuseRange(UUID.randomUUID(), ANNA, GROUP, day(9, 30), day(9, 30),
                ExcuseReason.OFFICIAL);
        List<AttendanceTally.Counted> counted = AttendanceTally.classify(List.of(
                absence(ANNA, day(9, 29), 1, STP, false),
                absence(ANNA, day(9, 30), 1, NDKS, false),
                absence(ANNA, day(10, 1), 1, STP, false),
                absence(BOHDAN, day(10, 1), 2, NDKS, false)), List.of(excuse));

        assertThat(AttendanceTally.byStudent(counted)).containsOnly(
                Map.entry(ANNA, new Hours(6, 2)), Map.entry(BOHDAN, new Hours(2, 0)));
        assertThat(AttendanceTally.byStudentAndMonth(counted).get(ANNA)).containsOnly(
                Map.entry(YearMonth.of(2026, 9), new Hours(4, 2)), Map.entry(YearMonth.of(2026, 10), new Hours(2, 0)));
        assertThat(AttendanceTally.byStudentAndDiscipline(counted).get(ANNA)).containsOnly(
                Map.entry(STP, new Hours(4, 0)), Map.entry(NDKS, new Hours(2, 2)));
        assertThat(AttendanceTally.sum(AttendanceTally.byStudent(counted).values())).isEqualTo(new Hours(8, 2));
        assertThat(new Hours(8, 2).unexcused()).isEqualTo(6);
    }

    @ParameterizedTest
    @CsvSource({"0,NONE", "19,NONE", "20,WARN", "39,WARN", "40,CRITICAL", "200,CRITICAL"})
    void aReachedThresholdCounts(int unexcused, AbsenceLevel level) {
        assertThat(rules(ThresholdScope.SEMESTER).levelOf(unexcused)).isEqualTo(level);
    }

    @Test
    void theMonthScopeMeasuresTheWorstMonth() {
        Hours whole = new Hours(36, 0);
        List<Hours> months = List.of(new Hours(18, 0), new Hours(18, 0));
        assertThat(AttendanceTally.level(rules(ThresholdScope.SEMESTER), whole, months)).isEqualTo(AbsenceLevel.WARN);
        assertThat(AttendanceTally.measured(rules(ThresholdScope.SEMESTER), whole, months)).isEqualTo(36);
        assertThat(AttendanceTally.level(rules(ThresholdScope.MONTH), whole, months)).isEqualTo(AbsenceLevel.NONE);
        assertThat(AttendanceTally.measured(rules(ThresholdScope.MONTH), whole, months)).isEqualTo(18);
        assertThat(AttendanceTally.level(rules(ThresholdScope.MONTH), whole,
                List.of(new Hours(10, 0), new Hours(26, 2)))).isEqualTo(AbsenceLevel.WARN);
        assertThat(AttendanceTally.measured(rules(ThresholdScope.MONTH), Hours.ZERO, List.of())).isZero();
    }

    @Test
    void invalidValuesAreRefused() {
        assertThatThrownBy(() -> new Hours(2, 4)).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> new CuratorRules(0, 20, 20, ThresholdScope.SEMESTER, RISK))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> new ExcuseRange(UUID.randomUUID(), ANNA, GROUP, day(10, 2), day(10, 1),
                ExcuseReason.OTHER)).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> new RiskParameters(1, 1, BigDecimal.ONE, AbsenceLevel.NONE, 1))
                .isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    void asOfIsTodayClampedIntoTheSemester() {
        SemesterRef semester = new SemesterRef(UUID.randomUUID(), "I", day(9, 1), day(12, 30));
        assertThat(CuratorReadService.asOf(semester, day(11, 20))).isEqualTo(day(11, 20));
        assertThat(CuratorReadService.asOf(semester, LocalDate.of(2026, 8, 20))).isEqualTo(day(9, 1));
        assertThat(CuratorReadService.asOf(semester, LocalDate.of(2027, 1, 15))).isEqualTo(day(12, 30));
    }

    private static CuratorRules rules(ThresholdScope scope) {
        return new CuratorRules(0, 20, 40, scope, RISK);
    }

    private static StudentAbsence absence(UUID student, LocalDate date, int pair, UUID discipline, boolean excused) {
        return new StudentAbsence(student, date, pair, discipline, 2, excused);
    }

    private static LocalDate day(int month, int day) {
        return LocalDate.of(2026, month, day);
    }
}
