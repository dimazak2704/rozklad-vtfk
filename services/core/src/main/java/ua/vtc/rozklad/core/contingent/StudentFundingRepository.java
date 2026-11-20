package ua.vtc.rozklad.core.contingent;

import java.util.Collection;
import java.util.List;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;

public interface StudentFundingRepository extends JpaRepository<StudentFunding, UUID> {

    List<StudentFunding> findAllByStudentIdOrderByValidFrom(UUID studentId);

    List<StudentFunding> findAllByStudentIdInOrderByValidFrom(Collection<UUID> studentIds);
}
