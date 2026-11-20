package ua.vtc.rozklad.core.contingent.internal;

import java.util.List;
import java.util.UUID;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;
import ua.vtc.rozklad.core.catalog.SubgroupUsage;
import ua.vtc.rozklad.core.contingent.StudentSubgroupRepository;

/** A subgroup with students assigned to it (history included) is in use: the catalog refuses to delete it. */
@Component
class ContingentSubgroupUsage implements SubgroupUsage {

    private final StudentSubgroupRepository subgroups;

    ContingentSubgroupUsage(StudentSubgroupRepository subgroups) {
        this.subgroups = subgroups;
    }

    @Override
    @Transactional(readOnly = true)
    public List<String> usagesOf(UUID groupId, int subgroupNumber) {
        long count = subgroups.countByGroupIdAndSubgroupNumber(groupId, subgroupNumber);
        return count == 0 ? List.of() : List.of("студенти в підгрупі, записів: %d".formatted(count));
    }
}
