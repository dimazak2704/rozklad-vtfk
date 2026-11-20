package ua.vtc.rozklad.core.contingent;

import jakarta.persistence.LockModeType;
import java.time.LocalDate;
import java.util.Collection;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.JpaSpecificationExecutor;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Query;

public interface StudentRepository extends JpaRepository<Student, UUID>, JpaSpecificationExecutor<Student> {

    /**
     * Locks the student row ({@code SELECT … FOR UPDATE}) before their memberships, funding or subgroups are
     * read and changed, so two concurrent changes cannot create overlapping spans. Call inside a transaction;
     * lock several students in id order.
     */
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select s from Student s where s.id = :id")
    Optional<Student> lockById(UUID id);

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select s from Student s where s.id in :ids order by s.id")
    List<Student> lockAllById(Collection<UUID> ids);

    Optional<Student> findByRecordBookNo(String recordBookNo);

    List<Student> findAllByRecordBookNoIn(Collection<String> recordBookNos);

    @Query("select s from Student s where lower(s.email) = lower(:email)")
    Optional<Student> findByEmailIgnoreCase(String email);

    @Query("select s from Student s where lower(s.email) in :emails")
    List<Student> findAllByLowerEmailIn(Collection<String> emails);

    /** Students with a membership span in the group covering the date. */
    @Query("""
            select s from Student s where exists (select 1 from StudentMembership m where m.studentId = s.id
              and m.groupId = :groupId and m.validFrom <= :date and (m.validTo is null or m.validTo >= :date))
            """)
    List<Student> findAllInGroupOn(UUID groupId, LocalDate date);
}
