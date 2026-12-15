package ua.vtc.rozklad.core.order.internal.draft;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.LocalDate;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import ua.vtc.rozklad.contracts.ChangeKind;
import ua.vtc.rozklad.core.substitution.Change;

/** How a pair split into subgroups, or joined from them, prints both subgroups on one order row (DOMAIN §8). */
class ChangeRowsTest {

    @Test
    void splitPrintsBothSubgroupsOnOneRow() {
        Change split = change();
        split.setSecondSubgroup(UUID.randomUUID(), null);

        assertThat(ChangeRows.bySubgroup(split, "Гарболінська", "Прокопчук")).isEqualTo("Гарболінська/Прокопчук");
        assertThat(ChangeRows.bySubgroup(split, "11", "12")).isEqualTo("11/12");
        assertThat(ChangeRows.bySubgroup(split, "11", null)).as("subgroup 2 has no room yet").isEqualTo("11/");
        assertThat(ChangeRows.bySubgroup(split, "11", "11")).as("one room for both").isEqualTo("11");
        assertThat(ChangeRows.bySubgroup(split, null, null)).isNull();
    }

    @Test
    void otherChangesPrintTheirOwnValue() {
        assertThat(ChangeRows.bySubgroup(change(), "Непийвода", null)).isEqualTo("Непийвода");
        assertThat(ChangeRows.bySubgroup(change(), "6", "12")).isEqualTo("6");
    }

    @Test
    void pairJoinedFromBothSubgroupsPrintsBothOnItsLeftSide() {
        assertThat(ChangeRows.joinedText("Крисак Л.", "Харченко О.")).isEqualTo("Крисак Л./Харченко О.");
        assertThat(ChangeRows.joinedText("Ін.мова", "Ін.мова")).as("one discipline prints once").isEqualTo("Ін.мова");
        assertThat(ChangeRows.joinedText("Шидловська", null)).isEqualTo("Шидловська");
        assertThat(ChangeRows.joinedText(null, null)).isNull();
    }

    private static Change change() {
        return new Change(ChangeKind.REPLACE_DISCIPLINE, LocalDate.of(2026, 12, 15), 2, 2, UUID.randomUUID(), 0,
                "admin");
    }
}
