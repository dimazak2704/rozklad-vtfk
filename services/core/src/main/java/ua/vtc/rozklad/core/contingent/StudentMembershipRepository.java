package ua.vtc.rozklad.core.contingent;

import java.time.LocalDate;
import java.util.Collection;
import java.util.List;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;

public interface StudentMembershipRepository extends JpaRepository<StudentMembership, UUID> {

    List<StudentMembership> findAllByStudentIdOrderByValidFrom(UUID studentId);

    List<StudentMembership> findAllByStudentIdInOrderByValidFrom(Collection<UUID> studentIds);

    /** Spans in the group sharing a day with {@code [from, to]}. */
    @Query("""
            select m from StudentMembership m where m.groupId = :groupId
              and m.validFrom <= :to and (m.validTo is null or m.validTo >= :from)
            order by m.validFrom
            """)
    List<StudentMembership> findAllInGroupBetween(UUID groupId, LocalDate from, LocalDate to);
}
