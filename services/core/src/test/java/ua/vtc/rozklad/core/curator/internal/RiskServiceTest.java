package ua.vtc.rozklad.core.curator.internal;

import static org.assertj.core.api.Assertions.assertThat;

import java.math.BigDecimal;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import ua.vtc.rozklad.core.curator.RiskRules.Reason;
import ua.vtc.rozklad.core.curator.RiskRules.Rule;
import ua.vtc.rozklad.core.curator.internal.CuratorDtos.DisciplineDto;

/** The Ukrainian sentences of the risk reasons and the plural forms they use. */
class RiskServiceTest {

    private static final DisciplineDto STP = new DisciplineDto(UUID.randomUUID(), "СТП",
            "Сучасні технології проєктування");

    @Test
    void reasonsReadAsSentences() {
        assertThat(RiskService.text(reason(Rule.TWOS, 3, "2"), STP))
                .isEqualTo("СТП: 3 незадовільні оцінки (поріг — 2)");
        assertThat(RiskService.text(reason(Rule.TWOS, 5, "2"), STP))
                .isEqualTo("СТП: 5 незадовільних оцінок (поріг — 2)");
        assertThat(RiskService.text(reason(Rule.NOT_CERTIFIED, 1, "1"), STP))
                .isEqualTo("СТП: 1 × «на» (поріг — 1)");
        assertThat(RiskService.text(new Reason(Rule.AVERAGE, STP.id(), new BigDecimal("2.5"),
                new BigDecimal("3.00")), STP)).isEqualTo("СТП: середній бал 2,50 — нижче 3,00");
        assertThat(RiskService.text(new Reason(Rule.ABSENCES, null, BigDecimal.valueOf(24), BigDecimal.valueOf(20)),
                null)).isEqualTo("Пропуски без поважної причини: 24 год (поріг — 20 год)");
        assertThat(RiskService.text(new Reason(Rule.DEBTS, null, BigDecimal.valueOf(2), BigDecimal.ONE), null))
                .isEqualTo("Академічні заборгованості: 2 (поріг — 1)");
    }

    @Test
    void pluralFormsFollowUkrainian() {
        assertThat(RiskService.plural(1, "a", "b", "c")).isEqualTo("a");
        assertThat(RiskService.plural(21, "a", "b", "c")).isEqualTo("a");
        assertThat(RiskService.plural(11, "a", "b", "c")).isEqualTo("c");
        assertThat(RiskService.plural(2, "a", "b", "c")).isEqualTo("b");
        assertThat(RiskService.plural(14, "a", "b", "c")).isEqualTo("c");
        assertThat(RiskService.plural(24, "a", "b", "c")).isEqualTo("b");
        assertThat(RiskService.plural(0, "a", "b", "c")).isEqualTo("c");
        assertThat(RiskService.plural(112, "a", "b", "c")).isEqualTo("c");
    }

    private static Reason reason(Rule rule, int value, String threshold) {
        return new Reason(rule, STP.id(), BigDecimal.valueOf(value), new BigDecimal(threshold));
    }
}
