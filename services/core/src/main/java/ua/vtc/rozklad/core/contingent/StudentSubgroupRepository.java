package ua.vtc.rozklad.core.contingent;

import java.util.Collection;
import java.util.List;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;

public interface StudentSubgroupRepository extends JpaRepository<StudentSubgroup, UUID> {

    List<StudentSubgroup> findAllBySemesterIdAndGroupIdOrderByValidFrom(UUID semesterId, UUID groupId);

    List<StudentSubgroup> findAllBySemesterIdAndGroupIdAndStudentIdInOrderByValidFrom(UUID semesterId, UUID groupId,
                                                                                      Collection<UUID> studentIds);

    List<StudentSubgroup> findAllByStudentIdOrderByValidFrom(UUID studentId);

    List<StudentSubgroup> findAllBySemesterIdAndStudentIdAndGroupIdOrderByValidFrom(UUID semesterId, UUID studentId,
                                                                                    UUID groupId);

    /** The catalog asks before it deletes or renumbers a subgroup ({@code SubgroupUsage}). */
    long countByGroupIdAndSubgroupNumber(UUID groupId, int subgroupNumber);
}
