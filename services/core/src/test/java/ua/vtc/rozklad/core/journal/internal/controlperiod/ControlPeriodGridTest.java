package ua.vtc.rozklad.core.journal.internal.controlperiod;

import static org.assertj.core.api.Assertions.assertThat;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import ua.vtc.rozklad.core.journal.ColumnKind;
import ua.vtc.rozklad.core.journal.ColumnState;
import ua.vtc.rozklad.core.journal.ControlPeriodStatus;
import ua.vtc.rozklad.core.journal.MarkAverageMode;
import ua.vtc.rozklad.core.journal.internal.controlperiod.ControlPeriodCalculator.Column;
import ua.vtc.rozklad.core.journal.internal.controlperiod.ControlPeriodGrid.Computed;
import ua.vtc.rozklad.core.journal.internal.controlperiod.ControlPeriodGrid.Entry;
import ua.vtc.rozklad.core.journal.internal.controlperiod.ControlPeriodGrid.StoredConfigView;

/** {@link ControlPeriodGrid}: a whole gradebook's КП values at once, with the override read from the КП cell. */
class ControlPeriodGridTest {

    private static final LocalDate STARTS = LocalDate.of(2026, 9, 1);
    private static final LocalDate ENDS = LocalDate.of(2026, 10, 31);

    private final UUID kp1 = UUID.randomUUID();
    private final UUID kp2 = UUID.randomUUID();
    private final UUID september = UUID.randomUUID();
    private final UUID november = UUID.randomUUID();
    private final UUID anna = UUID.randomUUID();
    private final UUID borys = UUID.randomUUID();
    private final UUID viktor = UUID.randomUUID();

    private final List<Column> columns = List.of(
            new Column(september, ColumnKind.LESSON, ColumnState.ACTIVE, STARTS.plusDays(10), true),
            new Column(kp1, ColumnKind.CONTROL_PERIOD, ColumnState.ACTIVE, ENDS, false),
            new Column(november, ColumnKind.LESSON, ColumnState.ACTIVE, ENDS.plusDays(10), true),
            new Column(kp2, ColumnKind.CONTROL_PERIOD, ColumnState.ACTIVE, ENDS.plusDays(30), false));
    private final List<StoredConfigView> configs = List.of(
            new StoredConfigView(kp1, ControlPeriodSettings.defaults(STARTS, ENDS)),
            new StoredConfigView(kp2, ControlPeriodSettings.defaults(ENDS.plusDays(1), ENDS.plusDays(30))));

    @Test
    void everyControlPeriodGetsItsOwnValuesAndTheOverrideComesFromItsCell() {
        List<Entry> entries = List.of(
                new Entry(september, anna, 5, null, null, null),
                new Entry(november, anna, 3, null, null, null),
                new Entry(kp2, anna, 4, null, null, "Перескладання"),
                new Entry(september, borys, null, MarkAverageMode.IGNORE, null, null),
                new Entry(november, borys, 2, null, null, null));

        Map<UUID, Computed> computed = ControlPeriodGrid.compute(configs, columns, entries, null);

        assertThat(computed).containsOnlyKeys(kp1, kp2);
        assertThat(computed.get(kp1).results()).containsOnlyKeys(anna);
        assertThat(computed.get(kp1).results().get(anna).value()).isEqualTo(new BigDecimal("5"));
        assertThat(computed.get(kp2).results()).containsOnlyKeys(anna, borys);
        assertThat(computed.get(kp2).results().get(anna).status()).isEqualTo(ControlPeriodStatus.OVERRIDDEN);
        assertThat(computed.get(kp2).results().get(anna).value()).isEqualTo(new BigDecimal("4"));
        assertThat(computed.get(kp2).results().get(anna).computed()).isEqualTo(new BigDecimal("3"));
        assertThat(computed.get(kp2).results().get(anna).overrideReason()).isEqualTo("Перескладання");
        assertThat(computed.get(kp2).results().get(borys).value()).isEqualTo(new BigDecimal("2"));
    }

    @Test
    void aMarkOrCommentInTheControlPeriodCellIsNotAnOverride() {
        List<Entry> entries = List.of(
                new Entry(september, anna, 4, null, null, null),
                new Entry(kp1, anna, null, MarkAverageMode.IGNORE, null, null));

        Computed kp = ControlPeriodGrid.compute(configs, columns, entries, null).get(kp1);

        assertThat(kp.results().get(anna).status()).isEqualTo(ControlPeriodStatus.COMPUTED);
        assertThat(kp.results().get(anna).value()).isEqualTo(new BigDecimal("4"));
    }

    @Test
    void onlyTheAskedStudentsAreComputed() {
        List<Entry> entries = List.of(
                new Entry(september, anna, 4, null, null, null),
                new Entry(september, viktor, 2, null, null, null));

        Computed kp = ControlPeriodGrid.compute(configs, columns, entries, Set.of(anna)).get(kp1);

        assertThat(kp.results()).containsOnlyKeys(anna);
    }
}
