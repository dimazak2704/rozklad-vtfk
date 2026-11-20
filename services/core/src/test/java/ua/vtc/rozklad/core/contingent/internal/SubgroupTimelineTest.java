package ua.vtc.rozklad.core.contingent.internal;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import ua.vtc.rozklad.core.contingent.internal.SubgroupTimeline.Plan;
import ua.vtc.rozklad.core.contingent.internal.SubgroupTimeline.Row;

class SubgroupTimelineTest {

    private static final LocalDate SEP_1 = LocalDate.of(2026, 9, 1);
    private static final LocalDate NOV_2 = LocalDate.of(2026, 11, 2);

    @Test
    void firstAssignmentInsertsAnOpenRow() {
        Plan plan = SubgroupTimeline.plan(List.of(), SEP_1, 1);

        assertThat(plan.delete()).isEmpty();
        assertThat(plan.endOn()).isEmpty();
        assertThat(plan.insert()).isEqualTo(1);
    }

    @Test
    void theSameSubgroupAgainChangesNothing() {
        Row row = new Row(UUID.randomUUID(), 2, SEP_1, null);

        assertThat(SubgroupTimeline.plan(List.of(row), NOV_2, 2).unchanged()).isTrue();
        assertThat(SubgroupTimeline.plan(List.of(), NOV_2, null).unchanged()).isTrue();
    }

    @Test
    void aMoveMidSemesterKeepsTheHistory() {
        Row row = new Row(UUID.randomUUID(), 1, SEP_1, null);

        Plan plan = SubgroupTimeline.plan(List.of(row), NOV_2, 2);

        assertThat(plan.delete()).isEmpty();
        assertThat(plan.endOn()).isEqualTo(Map.of(row.id(), LocalDate.of(2026, 11, 1)));
        assertThat(plan.insert()).isEqualTo(2);
    }

    @Test
    void rowsFromTheDateOnAreReplaced() {
        Row old = new Row(UUID.randomUUID(), 1, SEP_1, NOV_2.minusDays(1));
        Row moved = new Row(UUID.randomUUID(), 2, NOV_2, null);

        Plan plan = SubgroupTimeline.plan(List.of(old, moved), SEP_1, 1);

        assertThat(plan.delete()).containsExactlyInAnyOrder(old.id(), moved.id());
        assertThat(plan.endOn()).isEmpty();
        assertThat(plan.insert()).isEqualTo(1);
    }

    @Test
    void aClosedRowWithTheSameNumberIsReopenedAsANewRow() {
        Row ended = new Row(UUID.randomUUID(), 1, SEP_1, NOV_2);

        Plan plan = SubgroupTimeline.plan(List.of(ended), NOV_2, 1);

        assertThat(plan.unchanged()).isFalse();
        assertThat(plan.endOn()).isEqualTo(Map.of(ended.id(), NOV_2.minusDays(1)));
        assertThat(plan.insert()).isEqualTo(1);
    }

    @Test
    void removalEndsTheRowWithoutANewOne() {
        Row row = new Row(UUID.randomUUID(), 1, SEP_1, null);

        Plan plan = SubgroupTimeline.plan(List.of(row), NOV_2, null);

        assertThat(plan.endOn()).containsKey(row.id());
        assertThat(plan.insert()).isNull();
    }
}
