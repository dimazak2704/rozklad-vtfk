package ua.vtc.rozklad.core.contingent;

import java.time.Instant;
import java.util.Optional;
import java.util.UUID;

/**
 * Claim codes of students (S-02, ROADMAP §5.8, DEC-21): a 10-character code on a printed slip with a QR of
 * {@code /claim#CODE}; the student completes it with a Google sign-in. The admin issues them in wave 1; the curator
 * of the group (3-3b) calls the same facade after its own scope check. Callers check who may act on the student.
 */
public interface StudentClaims {

    /**
     * A new code for the student (72 h); the previous one stops working. The code itself is returned only here and
     * never stored.
     *
     * @throws ua.vtc.rozklad.core.shared.error.NotFoundException 404 unknown student
     * @throws ua.vtc.rozklad.core.shared.error.BusinessRuleException 422 {@code STUDENT_NOT_STUDYING}
     * @throws org.springframework.web.ErrorResponseException 409 {@code STUDENT_ALREADY_SIGNED_IN},
     *         {@code ACCOUNT_IS_STAFF}, {@code ACCOUNT_NOT_STUDENT}, {@code ACCOUNT_DISABLED},
     *         {@code ACCOUNT_LINKED_ELSEWHERE}; 503 when auth cannot be asked
     */
    IssuedClaim issue(UUID studentId, String actor);

    /**
     * Revokes the student's current code.
     *
     * @throws ua.vtc.rozklad.core.shared.error.NotFoundException 404 unknown student or no code to revoke
     * @throws org.springframework.orm.ObjectOptimisticLockingFailureException stale {@code version} (409)
     */
    void revoke(UUID studentId, long version, String actor);

    /** The student's latest code with its state; empty when none was ever issued. */
    Optional<ClaimView> current(UUID studentId);

    enum ClaimState { OPEN, USED, EXPIRED, REVOKED }

    /**
     * @param code         the canonical code ({@code 7KD2MQX4PA}); print it as {@code 7KD2M-QX4PA}
     * @param studentName  «Прізвище Ім'я По батькові» for the slip
     */
    record IssuedClaim(UUID claimId, UUID studentId, String code, String studentName, String groupCode,
            Instant expiresAt, long version) {

        @Override
        public String toString() {
            return "IssuedClaim[claimId=" + claimId + ", studentId=" + studentId + ", code=***]";
        }
    }

    /**
     * @param usageChecked {@code false} when auth could not be asked whether an open code was used (the state is
     *                     then what core knows: {@code OPEN} or {@code EXPIRED})
     */
    record ClaimView(UUID claimId, UUID studentId, ClaimState state, Instant expiresAt, Instant createdAt,
            String createdBy, long version, boolean usageChecked) {
    }
}
