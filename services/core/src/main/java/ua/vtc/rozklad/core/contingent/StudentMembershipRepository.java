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

    /** The same spans with their students: {@code [StudentMembership, Student]} rows, one query. */
    @Query("""
            select m, s from StudentMembership m join Student s on s.id = m.studentId where m.groupId = :groupId
              and m.validFrom <= :to and (m.validTo is null or m.validTo >= :from)
            order by m.validFrom
            """)
    List<Object[]> findAllInGroupBetweenWithStudents(UUID groupId, LocalDate from, LocalDate to);

    /** {@code [groupId, students]}: distinct students with a span in the group sharing a day with the range. */
    @Query("""
            select m.groupId, count(distinct m.studentId) from StudentMembership m where m.groupId in :groupIds
              and m.validFrom <= :to and (m.validTo is null or m.validTo >= :from)
            group by m.groupId
            """)
    List<Object[]> countStudentsByGroup(Collection<UUID> groupIds, LocalDate from, LocalDate to);
}
