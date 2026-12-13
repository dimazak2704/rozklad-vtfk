package ua.vtc.rozklad.core.rating;

import jakarta.persistence.LockModeType;
import java.util.Collection;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.domain.Limit;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Query;

public interface RatingExtraClaimRepository extends JpaRepository<RatingExtraClaim, UUID> {

    /** The student's claims, newest first. */
    List<RatingExtraClaim> findByStudentIdOrderByCreatedAtDescIdDesc(UUID studentId);

    /** The claim locked for a decision, so two curators never both decide it. */
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select c from RatingExtraClaim c where c.id = :id")
    Optional<RatingExtraClaim> findForUpdate(UUID id);

    /** Claims of the groups, newest first (the curator's queue). */
    List<RatingExtraClaim> findByGroupIdInOrderByCreatedAtDescIdDesc(Collection<UUID> groups, Limit limit);

    /** Claims of the groups in one status, newest first. */
    List<RatingExtraClaim> findByGroupIdInAndStatusOrderByCreatedAtDescIdDesc(Collection<UUID> groups,
                                                                               ClaimStatus status, Limit limit);

    /** Every claim, newest first (an admin's queue). */
    List<RatingExtraClaim> findAllByOrderByCreatedAtDescIdDesc(Limit limit);

    /** Every claim in one status, newest first. */
    List<RatingExtraClaim> findByStatusOrderByCreatedAtDescIdDesc(ClaimStatus status, Limit limit);

    /** How many claims of the student in the semester are in the status (the cap on open claims). */
    long countByStudentIdAndSemesterIdAndStatus(UUID studentId, UUID semesterId, ClaimStatus status);

    /** Serializes the student's submissions until the end of the transaction, so the cap cannot race. */
    @Query(value = "select 1 from pg_advisory_xact_lock(hashtextextended(:key, 0))", nativeQuery = true)
    Integer acquireAdvisoryLock(String key);

    /** Points and counts of the student's claims in the semester by status: {@code [status, sum, count]}. */
    @Query("""
            select c.status, sum(c.points), count(c) from RatingExtraClaim c
            where c.studentId = :studentId and c.semesterId = :semesterId group by c.status""")
    List<Object[]> totals(UUID studentId, UUID semesterId);
}
