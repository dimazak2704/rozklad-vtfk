package ua.vtc.rozklad.core.order.internal.view;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import ua.vtc.rozklad.contracts.OrderRowType;
import ua.vtc.rozklad.core.order.OrderItemContent;
import ua.vtc.rozklad.core.order.OrderSection;
import ua.vtc.rozklad.core.order.internal.view.OrderCorrections.Difference;
import ua.vtc.rozklad.core.order.internal.view.OrderCorrections.Row;

/** Which printed rows a correction adds, changes or removes. */
class OrderCorrectionsTest {

    private static final UUID KRYSAK_OFF = UUID.randomUUID();
    private static final UUID NEPYIVODA_IN = UUID.randomUUID();

    private final Row replacement = row(OrderSection.CHANGES, "1КІ2", "2", OrderRowType.REPLACEMENT, "Прокопчук",
            null, KRYSAK_OFF);
    private final Row swap = row(OrderSection.CHANGES, "4КІ1", "2", OrderRowType.REPLACEMENT, "Непийвода", "6",
            NEPYIVODA_IN);

    @Test
    void sameRowsInAnyOrderAreNoDifference() {
        Difference difference = OrderCorrections.between(List.of(replacement, swap), List.of(swap, replacement));

        assertThat(difference.isEmpty()).isTrue();
        assertThat(difference.changeIds()).isEmpty();
    }

    @Test
    void aNewRowIsAddedAndKeepsTheOthersOut() {
        Row roomChange = row(OrderSection.ROOM_CHANGES, "4КІ1", "3", OrderRowType.ROOM_CHANGE, null, "12",
                UUID.randomUUID());

        Difference difference = OrderCorrections.between(List.of(replacement, swap),
                List.of(replacement, swap, roomChange));

        assertThat(difference.added()).containsExactly(roomChange);
        assertThat(difference.removed()).isEmpty();
        assertThat(difference.changeIds()).containsExactly(roomChange.content().changeId());
    }

    @Test
    void aChangedRowIsRemovedInItsOldTextAndAddedInItsNewOne() {
        Row otherRoom = row(OrderSection.CHANGES, "4КІ1", "2", OrderRowType.REPLACEMENT, "Непийвода", "12",
                NEPYIVODA_IN);

        Difference difference = OrderCorrections.between(List.of(replacement, swap), List.of(replacement, otherRoom));

        assertThat(difference.added()).containsExactly(otherRoom);
        assertThat(difference.removed()).containsExactly(swap);
        assertThat(difference.changeIds()).containsExactly(NEPYIVODA_IN);
    }

    @Test
    void repeatedRowsAreCountedAndTheSectionMatters() {
        Row asScheduled = row(OrderSection.CHANGES, "1ТК1", "5", OrderRowType.AS_SCHEDULED, null, null, null);
        Row sameTextAsRoomChange = new Row(OrderSection.ROOM_CHANGES, asScheduled.content());

        Difference difference = OrderCorrections.between(List.of(asScheduled, asScheduled),
                List.of(asScheduled, sameTextAsRoomChange));

        assertThat(difference.added()).containsExactly(sameTextAsRoomChange);
        assertThat(difference.removed()).containsExactly(asScheduled);
        assertThat(difference.changeIds()).as("rows without a change name none").isEmpty();
    }

    private static Row row(OrderSection section, String group, String pair, OrderRowType type, String toTeacher,
                           String room, UUID changeId) {
        return new Row(section, new OrderItemContent(group, pair, type, "Ін. мова", "Крисак Л.", "Відп.",
                "Ін. мова", toTeacher, room, changeId));
    }
}
