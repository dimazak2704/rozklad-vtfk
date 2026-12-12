package ua.vtc.rozklad.core.journal.internal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.tuple;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import ua.vtc.rozklad.core.journal.ColumnKind;
import ua.vtc.rozklad.core.journal.ColumnState;
import ua.vtc.rozklad.core.journal.ControlPeriodStatus;
import ua.vtc.rozklad.core.journal.MarkAverageMode;
import ua.vtc.rozklad.core.journal.StudentColumnExplanation.ControlPeriodBreakdown;
import ua.vtc.rozklad.core.journal.StudentColumnExplanation.Source;
import ua.vtc.rozklad.core.journal.StudentColumnExplanation.SourceNote;
import ua.vtc.rozklad.core.journal.StudentControlPeriod;
import ua.vtc.rozklad.core.journal.internal.StudentColumnRow.KpConfig;
import ua.vtc.rozklad.core.journal.internal.StudentColumnRow.Meta;
import ua.vtc.rozklad.core.journal.internal.controlperiod.ControlPeriodSettings;
import ua.vtc.rozklad.core.journal.internal.controlperiod.Rounding;
import ua.vtc.rozklad.core.journal.internal.controlperiod.SourceMode;

/**
 * {@link StudentControlPeriodView}: the student's КП equals the grid's rules (sources, ignored marks, the minimum of
 * grades, rounding, a hand-set value), and the breakdown names only the student's own cells.
 */
class StudentControlPeriodViewTest {

    private static final UUID BOOK = UUID.randomUUID();
    private static final LocalDate FROM = LocalDate.of(2026, 9, 1);
    private static final LocalDate TO = LocalDate.of(2026, 10, 31);

    private final List<StudentColumnRow> rows = new ArrayList<>();
    private int position;

    @Test
    void theValueIsTheRoundedMeanOfTheCountedCellsInThePeriod() {
        StudentColumnRow five = lesson(LocalDate.of(2026, 9, 7), 5, null, null);
        StudentColumnRow four = lesson(LocalDate.of(2026, 9, 14), 4, null, null);
        lesson(LocalDate.of(2026, 9, 21), null, MarkAverageMode.IGNORE, null);               // «н»: skipped
        lesson(LocalDate.of(2026, 11, 2), 1, null, null);                                     // outside
        hidden(LocalDate.of(2026, 9, 28), 1);                                                 // hidden: never
        StudentColumnRow kp = kp(settings(Rounding.HALF_UP, 0, 1), null, null);
        StudentControlPeriodView view = new StudentControlPeriodView(rows);

        StudentControlPeriod value = view.value(kp);
        ControlPeriodBreakdown breakdown = view.breakdown(kp, row -> true);

        assertThat(value.value()).isEqualByComparingTo("5");          // 4,5 half up
        assertThat(value.status()).isEqualTo(ControlPeriodStatus.COMPUTED);
        assertThat(value.number()).isEqualTo(1);
        assertThat(breakdown.used()).extracting(Source::columnId, Source::value)
                .containsExactly(tuple(five.id(), new BigDecimal("5")), tuple(four.id(), new BigDecimal("4")));
        assertThat(breakdown.skipped()).singleElement()
                .extracting(Source::note).isEqualTo(SourceNote.MARK_IGNORED);
        assertThat(breakdown.average()).isEqualByComparingTo("4.50");
        assertThat(breakdown.computed()).isEqualByComparingTo("5");
        assertThat(breakdown.excluded()).isEmpty();
    }

    @Test
    void roundingAndDecimalsFollowTheConfiguration() {
        lesson(LocalDate.of(2026, 9, 7), 5, null, null);
        lesson(LocalDate.of(2026, 9, 14), 4, null, null);
        StudentColumnRow floor = kp(settings(Rounding.FLOOR, 0, 1), null, null);

        assertThat(new StudentControlPeriodView(rows).value(floor).value()).isEqualByComparingTo("4");

        rows.remove(floor);
        StudentColumnRow tenths = kp(settings(Rounding.HALF_UP, 1, 1), null, null);
        assertThat(new StudentControlPeriodView(rows).value(tenths).value()).isEqualByComparingTo("4.5");
    }

    @Test
    void tooFewGradesGiveNoValueButTheMeanIsShown() {
        lesson(LocalDate.of(2026, 9, 7), 5, null, null);
        StudentColumnRow kp = kp(settings(Rounding.HALF_UP, 0, 3), null, null);
        StudentControlPeriodView view = new StudentControlPeriodView(rows);

        assertThat(view.value(kp).status()).isEqualTo(ControlPeriodStatus.TOO_FEW_GRADES);
        assertThat(view.value(kp).value()).isNull();
        assertThat(view.breakdown(kp, row -> true).average()).isEqualByComparingTo("5.00");
    }

    @Test
    void aHandSetValueWinsAndKeepsItsReasonAndTheComputedValue() {
        lesson(LocalDate.of(2026, 9, 7), 3, null, null);
        StudentColumnRow kp = kp(settings(Rounding.HALF_UP, 0, 1), 5, "Перескладання теми");
        StudentControlPeriodView view = new StudentControlPeriodView(rows);

        ControlPeriodBreakdown breakdown = view.breakdown(kp, row -> true);

        assertThat(view.value(kp).value()).isEqualByComparingTo("5");
        assertThat(view.value(kp).overridden()).isTrue();
        assertThat(breakdown.overrideReason()).isEqualTo("Перескладання теми");
        assertThat(breakdown.computed()).isEqualByComparingTo("3");
    }

    @Test
    void nothingToCountIsNoGrades() {
        StudentColumnRow kp = kp(settings(Rounding.HALF_UP, 0, 1), null, null);

        StudentControlPeriod value = new StudentControlPeriodView(rows).value(kp);

        assertThat(value.status()).isEqualTo(ControlPeriodStatus.NO_GRADES);
        assertThat(value.value()).isNull();
    }

    @Test
    void visibleGradedColumnsLeftOutInsideThePeriodAreListedWithWhy() {
        StudentColumnRow module = custom(ColumnKind.MODULE, LocalDate.of(2026, 9, 10), 2, false);
        StudentColumnRow unticked = lesson(LocalDate.of(2026, 9, 11), 4, null, null);
        StudentColumnRow invisible = custom(ColumnKind.LAB, LocalDate.of(2026, 9, 12), 5, false);
        StudentColumnRow kp = kp(new ControlPeriodSettings(SourceMode.PERIOD_AUTO, ControlPeriodSettings.ALL_KINDS,
                Rounding.HALF_UP, 0, 1, FROM, TO, Map.of(unticked.id(), false)), null, null);

        ControlPeriodBreakdown breakdown = new StudentControlPeriodView(rows)
                .breakdown(kp, row -> !row.id().equals(invisible.id()));

        assertThat(breakdown.excluded()).extracting(Source::columnId, Source::note).containsExactly(
                tuple(module.id(), SourceNote.NOT_COUNTED), tuple(unticked.id(), SourceNote.UNTICKED));
        assertThat(breakdown.status()).isEqualTo(ControlPeriodStatus.NO_GRADES);
    }

    @Test
    void aControlPeriodWithoutConfigurationShowsOnlyAHandSetValue() {
        StudentColumnRow bare = row(ColumnKind.CONTROL_PERIOD, ColumnState.ACTIVE, TO, true, true, 4, null, null,
                null);
        StudentControlPeriodView view = new StudentControlPeriodView(rows);

        assertThat(view.value(bare).value()).isEqualByComparingTo("4");
        assertThat(view.value(bare).status()).isEqualTo(ControlPeriodStatus.OVERRIDDEN);
        assertThat(view.breakdown(bare, row -> true)).isNull();
    }

    @Test
    void theLatestValueIsTheLastOneWithAValueInOrder() {
        UUID id = UUID.randomUUID();
        List<StudentControlPeriod> ordered = List.of(
                new StudentControlPeriod(id, 1, FROM, TO, new BigDecimal("3"), ControlPeriodStatus.COMPUTED, false),
                new StudentControlPeriod(id, 2, TO, TO.plusDays(30), new BigDecimal("5"),
                        ControlPeriodStatus.COMPUTED, false),
                new StudentControlPeriod(id, 3, TO, TO.plusDays(60), null, ControlPeriodStatus.TOO_FEW_GRADES,
                        false));

        assertThat(StudentControlPeriodView.latestValue(ordered)).isEqualByComparingTo("5");
        assertThat(StudentControlPeriodView.latestValue(List.of())).isNull();
    }

    private static ControlPeriodSettings settings(Rounding rounding, int decimals, int minGrades) {
        return new ControlPeriodSettings(SourceMode.PERIOD_AUTO, Set.copyOf(ControlPeriodSettings.ALL_KINDS),
                rounding, decimals, minGrades, FROM, TO, Map.of());
    }

    private StudentColumnRow lesson(LocalDate day, Integer grade, MarkAverageMode mode, BigDecimal value) {
        return row(ColumnKind.LESSON, ColumnState.ACTIVE, day, true, true, grade, mode, value, null);
    }

    private StudentColumnRow hidden(LocalDate day, int grade) {
        return row(ColumnKind.LESSON, ColumnState.HIDDEN, day, true, true, grade, null, null, null);
    }

    private StudentColumnRow custom(ColumnKind kind, LocalDate day, int grade, boolean counts) {
        return row(kind, ColumnState.ACTIVE, day, counts, true, grade, null, null, null);
    }

    private StudentColumnRow kp(ControlPeriodSettings settings, Integer handSet, String reason) {
        StudentColumnRow row = new StudentColumnRow(UUID.randomUUID(), BOOK, ColumnKind.CONTROL_PERIOD,
                ColumnState.ACTIVE, settings.endsOn(), 200 + position++, 0, true, handSet != null, handSet, null, null,
                null, reason, new KpConfig(1, false, settings), Meta.NONE);
        rows.add(row);
        return row;
    }

    @SuppressWarnings("java:S107")
    private StudentColumnRow row(ColumnKind kind, ColumnState state, LocalDate day, boolean counts, boolean hasCell,
                                 Integer grade, MarkAverageMode mode, BigDecimal value, KpConfig config) {
        StudentColumnRow row = new StudentColumnRow(UUID.randomUUID(), BOOK, kind, state, day, position++, 0, counts,
                hasCell, grade, mode == null ? null : UUID.randomUUID(), mode, value, null, config,
                new Meta(1, null, null, null));
        rows.add(row);
        return row;
    }
}
