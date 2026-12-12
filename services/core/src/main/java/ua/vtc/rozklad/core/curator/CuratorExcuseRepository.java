package ua.vtc.rozklad.core.curator;

import java.time.LocalDate;
import java.util.Collection;
import java.util.List;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface CuratorExcuseRepository extends JpaRepository<CuratorExcuse, UUID> {

    /** Excuses of the students sharing a day with the range, by student and start. */
    @Query("""
            select e from CuratorExcuse e
            where e.studentId in :studentIds and e.dateFrom <= :to and e.dateTo >= :from
            order by e.studentId, e.dateFrom, e.id""")
    List<CuratorExcuse> findOverlapping(@Param("studentIds") Collection<UUID> studentIds,
                                        @Param("from") LocalDate from, @Param("to") LocalDate to);

    /**
     * Excuses sharing a day with the range of every student with a membership in the group sharing a day with the
     * range (an excuse follows the student across groups), by student and start.
     */
    @Query(value = """
            SELECT e.* FROM curator_excuse e
            WHERE e.date_from <= :to AND e.date_to >= :from
              AND e.student_id IN (SELECT m.student_id FROM student_membership m
                                   WHERE m.group_id = :groupId AND m.valid_from <= :to
                                     AND (m.valid_to IS NULL OR m.valid_to >= :from))
            ORDER BY e.student_id, e.date_from, e.id""", nativeQuery = true)
    List<CuratorExcuse> findForGroupMembers(@Param("groupId") UUID groupId, @Param("from") LocalDate from,
                                            @Param("to") LocalDate to);

    /**
     * Locks the student's row until the end of the transaction, so two excuses of one student cannot be checked
     * for overlap at the same time; empty for an unknown student.
     */
    @Query(value = "SELECT CAST(s.id AS varchar) FROM student s WHERE s.id = :studentId FOR UPDATE",
            nativeQuery = true)
    List<String> lockStudent(@Param("studentId") UUID studentId);
}
