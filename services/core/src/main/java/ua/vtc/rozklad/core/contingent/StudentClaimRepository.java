package ua.vtc.rozklad.core.contingent;

import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;

/** Claim codes of students; not part of the module's API (other modules use {@link StudentClaims}). */
public interface StudentClaimRepository extends JpaRepository<StudentClaim, UUID> {

    /** The code that is not revoked (at most one, {@code uq_student_claim_open}); it may be expired or used. */
    @Query("select c from StudentClaim c where c.studentId = :studentId and c.revokedAt is null")
    Optional<StudentClaim> findOpen(UUID studentId);

    /** The student's codes, newest first. */
    List<StudentClaim> findAllByStudentIdOrderByCreatedAtDesc(UUID studentId);
}
