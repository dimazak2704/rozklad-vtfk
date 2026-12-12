package ua.vtc.rozklad.core.curator.internal.alert;

import static org.assertj.core.api.Assertions.assertThat;

import java.math.BigDecimal;
import java.time.YearMonth;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import ua.vtc.rozklad.core.curator.AbsenceLevel;
import ua.vtc.rozklad.core.curator.CuratorRules;
import ua.vtc.rozklad.core.curator.RiskParameters;
import ua.vtc.rozklad.core.curator.ThresholdScope;
import ua.vtc.rozklad.core.curator.internal.alert.AlertRules.Changes;
import ua.vtc.rozklad.core.curator.internal.alert.AlertRules.Reached;
import ua.vtc.rozklad.core.curator.internal.alert.AlertRules.Stored;

class AlertRulesTest {

    private static final CuratorRules SEMESTER = rules(ThresholdScope.SEMESTER);
    private static final CuratorRules MONTH = rules(ThresholdScope.MONTH);

    private static CuratorRules rules(ThresholdScope scope) {
        return new CuratorRules(1, 20, 40, scope, new RiskParameters(2, 1, new BigDecimal("3.00"),
                AbsenceLevel.WARN, 1));
    }

    @Test
    void aThresholdReachedExactlyCounts() {
        assertThat(AlertRules.reached(SEMESTER, 19, Map.of())).isEmpty();
        assertThat(AlertRules.reached(SEMESTER, 20, Map.of()))
                .containsExactly(new Reached(20, "SEMESTER", AbsenceLevel.WARN, 20));
        assertThat(AlertRules.reached(SEMESTER, 40, Map.of())).extracting(Reached::level)
                .containsExactly(AbsenceLevel.WARN, AbsenceLevel.CRITICAL);
    }

    @Test
    void theMonthScopeMeasuresEveryMonthOnItsOwn() {
        List<Reached> reached = AlertRules.reached(MONTH, 30, Map.of(YearMonth.of(2026, 10), 22,
                YearMonth.of(2026, 9), 8, YearMonth.of(2026, 11), 41));
        assertThat(reached).containsExactly(new Reached(20, "2026-10", AbsenceLevel.WARN, 22),
                new Reached(20, "2026-11", AbsenceLevel.WARN, 41),
                new Reached(40, "2026-11", AbsenceLevel.CRITICAL, 41));
    }

    @Test
    void aNewCrossingIsRaisedOnce() {
        List<Reached> reached = AlertRules.reached(SEMESTER, 22, Map.of());
        Changes first = AlertRules.changes(reached, List.of());
        assertThat(first.raise()).extracting(Reached::threshold).containsExactly(20);
        assertThat(first.suppress()).isEmpty();

        Changes again = AlertRules.changes(reached, List.of(new Stored(UUID.randomUUID(), 20, "SEMESTER", false)));
        assertThat(again.isEmpty()).isTrue();
        Changes delivered = AlertRules.changes(reached,
                List.of(new Stored(UUID.randomUUID(), 20, "SEMESTER", true)));
        assertThat(delivered.isEmpty()).isTrue();
    }

    @Test
    void aJumpOverBothThresholdsTellsOnlyTheHigher() {
        Changes changes = AlertRules.changes(AlertRules.reached(SEMESTER, 42, Map.of()), List.of());
        assertThat(changes.raise()).extracting(Reached::level).containsExactly(AbsenceLevel.CRITICAL);
        assertThat(changes.suppress()).extracting(Reached::level).containsExactly(AbsenceLevel.WARN);
    }

    @Test
    void theSecondThresholdAfterTheFirstIsRaised() {
        Changes changes = AlertRules.changes(AlertRules.reached(SEMESTER, 41, Map.of()),
                List.of(new Stored(UUID.randomUUID(), 20, "SEMESTER", true)));
        assertThat(changes.raise()).extracting(Reached::threshold).containsExactly(40);
        assertThat(changes.withdraw()).isEmpty();
    }

    @Test
    void anUndeliveredAlertThatNoLongerHoldsIsWithdrawnADeliveredOneStays() {
        UUID undelivered = UUID.randomUUID();
        UUID delivered = UUID.randomUUID();
        Changes changes = AlertRules.changes(AlertRules.reached(SEMESTER, 25, Map.of()), List.of(
                new Stored(delivered, 20, "SEMESTER", true), new Stored(undelivered, 40, "SEMESTER", false)));
        assertThat(changes.withdraw()).containsExactly(undelivered);
        assertThat(changes.raise()).isEmpty();

        Changes allGone = AlertRules.changes(AlertRules.reached(SEMESTER, 4, Map.of()),
                List.of(new Stored(delivered, 20, "SEMESTER", true)));
        assertThat(allGone.isEmpty()).isTrue();
    }

    @Test
    void aChangedRuleSetRaisesTheNewThresholdAndWithdrawsTheOldUndeliveredOne() {
        CuratorRules higher = new CuratorRules(2, 25, 50, ThresholdScope.SEMESTER, SEMESTER.risk());
        UUID old = UUID.randomUUID();
        Changes changes = AlertRules.changes(AlertRules.reached(higher, 26, Map.of()),
                List.of(new Stored(old, 20, "SEMESTER", false)));
        assertThat(changes.withdraw()).containsExactly(old);
        assertThat(changes.raise()).extracting(Reached::threshold).containsExactly(25);
    }

    @Test
    void aLowerThresholdBelowAKeptHigherOneIsNotNews() {
        // the critical alert is stored; the warn row was lost (for example deleted by hand): stored as delivered
        Changes changes = AlertRules.changes(AlertRules.reached(SEMESTER, 45, Map.of()),
                List.of(new Stored(UUID.randomUUID(), 40, "SEMESTER", true)));
        assertThat(changes.raise()).isEmpty();
        assertThat(changes.suppress()).extracting(Reached::threshold).containsExactly(20);
    }
}
