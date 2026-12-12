package ua.vtc.rozklad.core.load;

import java.util.UUID;

/**
 * One teacher row of a load item, flattened: who teaches which discipline to which group and cohort
 * ({@code subgroupNumber} 0 = the whole group of an unsplit item).
 */
public record LoadTeaching(UUID groupId, UUID disciplineId, boolean splitSubgroups, int subgroupNumber,
                           UUID teacherId) {
}
