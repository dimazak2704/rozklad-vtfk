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

    /** The student linked to the sign-in account ({@code student.account_id} is unique). */
    Optional<Student> findByAccountId(UUID accountId);

    @Query("select s.id from Student s where s.accountId = :accountId")
    Optional<UUID> findIdByAccountId(UUID accountId);

    /**
     * The profile of the student linked to the account on the date, in one statement ({@code GET /api/me} runs it on
     * every call): one row per subgroup assignment covering the date inside the semester that contains it, or one
     * row with {@code null} subgroup columns. Columns: student id, group id, group code (both {@code null} when the
     * student studies in no group on the date), discipline id ({@code null} = the default subgroup), subgroup number.
     * No rows when no student is linked to the account.
     */
    @Query(nativeQuery = true, value = """
            SELECT s.id, m.group_id, g.code, ss.discipline_id, ss.subgroup_number
            FROM student s
            LEFT JOIN student_membership m ON m.student_id = s.id
                AND m.valid_from <= :on AND (m.valid_to IS NULL OR m.valid_to >= :on)
            LEFT JOIN student_group g ON g.id = m.group_id
            LEFT JOIN (student_subgroup ss JOIN semester se ON se.id = ss.semester_id
                    AND se.starts_on <= :on AND se.ends_on >= :on)
                ON ss.student_id = s.id AND ss.group_id = m.group_id
                AND ss.valid_from <= :on AND (ss.valid_to IS NULL OR ss.valid_to >= :on)
            WHERE s.account_id = :accountId
            """)
    List<Object[]> findProfileRowsByAccountId(UUID accountId, LocalDate on);

    /** Students with a membership span in the group covering the date. */
    @Query("""
            select s from Student s where exists (select 1 from StudentMembership m where m.studentId = s.id
              and m.groupId = :groupId and m.validFrom <= :date and (m.validTo is null or m.validTo >= :date))
            """)
    List<Student> findAllInGroupOn(UUID groupId, LocalDate date);
}
