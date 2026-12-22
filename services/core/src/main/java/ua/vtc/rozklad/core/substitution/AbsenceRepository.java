package ua.vtc.rozklad.core.substitution;

import jakarta.persistence.LockModeType;
import java.time.Instant;
import java.time.LocalDate;
import java.util.Collection;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Query;
import ua.vtc.rozklad.contracts.AbsenceSource;

public interface AbsenceRepository extends JpaRepository<Absence, UUID> {

    /** Active absences that overlap {@code [from, to]} (optionally of one teacher). */
    @Query("""
            select a from Absence a
            where a.status = ua.vtc.rozklad.core.substitution.AbsenceStatus.ACTIVE
              and a.dateFrom <= :to and a.dateTo >= :from
              and (:teacherId is null or a.teacherId = :teacherId)
            order by a.dateFrom, a.createdAt
            """)
    List<Absence> findActiveOverlapping(LocalDate from, LocalDate to, UUID teacherId);

    List<Absence> findAllByTeacherIdOrderByDateFromDesc(UUID teacherId);

    /** Absences of a teacher created after {@code since} by other sources than {@code source}, cancelled too. */
    long countByTeacherIdAndSourceNotAndCreatedAtAfter(UUID teacherId, AbsenceSource source, Instant since);

    /**
     * The absence locked for an edit or a cancellation until the end of the transaction: decisions being made for it
     * ({@link #lockForDecisions}) are waited for, later ones wait. Read it with this method first, so its state is the
     * current one, and before {@link ChangeRepository#lockDecisionsOf}; {@link #lockTeacher}, when needed, goes before.
     */
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select a from Absence a where a.id = :id")
    Optional<Absence> lockById(UUID id);

    /**
     * The absences new decisions answer, locked against {@link #lockById} but not against each other
     * ({@code SELECT … FOR SHARE}), in the order of their ids. Call it before {@link ChangeRepository#lockDecisionsOf}:
     * a cancellation holds its absence when it asks for the dates.
     */
    @Lock(LockModeType.PESSIMISTIC_READ)
    @Query("select a from Absence a where a.id in :ids order by a.id")
    List<Absence> lockForDecisions(Collection<UUID> ids);

    /**
     * Serializes absence writes of one teacher (transaction-scoped advisory lock), so the overlap
     * check and the insert cannot interleave with a parallel request for the same teacher.
     */
    default void lockTeacher(UUID teacherId) {
        acquireAdvisoryLock("absence-teacher:" + teacherId);
    }

    @Query(value = "select 1 from pg_advisory_xact_lock(hashtextextended(:key, 0))", nativeQuery = true)
    Integer acquireAdvisoryLock(String key);
}
