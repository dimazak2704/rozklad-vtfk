package ua.vtc.rozklad.core.substitution;

import java.time.Instant;
import java.time.LocalDate;
import java.util.Collection;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import ua.vtc.rozklad.contracts.ChangeStatus;

public interface ChangeRepository extends JpaRepository<Change, UUID> {

    List<Change> findAllByDateOrderByCreatedAt(LocalDate date);

    List<Change> findAllByDateAndStatusIn(LocalDate date, Collection<ChangeStatus> statuses);

    List<Change> findAllByDateBetweenAndStatusIn(LocalDate from, LocalDate to, Collection<ChangeStatus> statuses);

    /** Changes with these statuses that give the teacher a pair (as the new teacher or a split's second one). */
    @Query("""
            select c from Change c
            where (c.newTeacherId = :teacherId or c.secondTeacherId = :teacherId)
              and c.status in :statuses
            """)
    List<Change> findAllAssignedToAndStatusIn(UUID teacherId, Collection<ChangeStatus> statuses);

    /** Every change that gives the teacher a pair, newest date first («Мої заміни»). */
    @Query("""
            select c from Change c
            where c.newTeacherId = :teacherId or c.secondTeacherId = :teacherId
            order by c.date desc, c.pairFrom asc
            """)
    List<Change> findAllAssignedTo(UUID teacherId);

    List<Change> findAllByAbsenceId(UUID absenceId);

    /** Those of the absences whose decisions a published order has; a new room only answers no absence (DOMAIN §7). */
    @Query("""
            select distinct c.absenceId from Change c
            where c.absenceId in :absenceIds
              and c.status = ua.vtc.rozklad.contracts.ChangeStatus.APPLIED
              and c.kind <> ua.vtc.rozklad.contracts.ChangeKind.ROOM_CHANGE
            """)
    Set<UUID> findAbsenceIdsWithApplied(Collection<UUID> absenceIds);

    List<Change> findAllByOrderId(UUID orderId);

    List<Change> findAllByOriginalLessonIdIn(Collection<UUID> lessonIds);

    List<Change> findAllBySwapLessonIdIn(Collection<UUID> lessonIds);

    /**
     * Serializes decisions about one date (transaction-scoped advisory lock): a teacher or a room is
     * shared by every group of the date, so the group-day lock alone lets two parallel requests
     * promise the same teacher to two groups. Take it before {@code LessonRepository.lockGroupDay}.
     */
    default void lockDecisionsOf(LocalDate date) {
        acquireAdvisoryLock("change-date:" + date);
    }

    /**
     * Date of a change without loading the entity: callers take {@link #lockDecisionsOf} first and only
     * then read the change, so they see what a decision that held the lock (a publication, a cancel)
     * committed instead of the state from before the wait.
     */
    @Query("select c.date from Change c where c.id = :id")
    Optional<LocalDate> findDateById(UUID id);

    @Query(value = "select 1 from pg_advisory_xact_lock(hashtextextended(:key, 0))", nativeQuery = true)
    Integer acquireAdvisoryLock(String key);

    /** Pending confirmations whose deadline has passed (reminders, DOMAIN §7). */
    @Query("""
            select c from Change c
            where c.status = ua.vtc.rozklad.contracts.ChangeStatus.PENDING_CONFIRMATION
              and c.confirmDeadline < :now
            """)
    List<Change> findOverduePending(Instant now);

    /**
     * Overdue pending confirmations of the current round that have not been reminded yet, for lessons from
     * {@code today} on (an earlier day's pair is over: nobody is reminded about it).
     */
    @Query("""
            select c.id from Change c
            where c.status = ua.vtc.rozklad.contracts.ChangeStatus.PENDING_CONFIRMATION
              and c.confirmDeadline < :now
              and c.remindedAt is null
              and c.date >= :today
            order by c.confirmDeadline
            """)
    List<UUID> findIdsToRemind(Instant now, LocalDate today);
}
