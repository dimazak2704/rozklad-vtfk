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

    /** Points and counts of the student's claims in the semester by status: {@code [status, sum, count]}. */
    @Query("""
            select c.status, sum(c.points), count(c) from RatingExtraClaim c
            where c.studentId = :studentId and c.semesterId = :semesterId group by c.status""")
    List<Object[]> totals(UUID studentId, UUID semesterId);
}
