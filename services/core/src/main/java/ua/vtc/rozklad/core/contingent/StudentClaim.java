package ua.vtc.rozklad.core.contingent;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.Table;
import java.time.Instant;
import java.util.Objects;
import java.util.UUID;
import ua.vtc.rozklad.core.shared.domain.BaseEntity;

/**
 * A claim code of a student (S-02, ROADMAP §5.8): only the SHA-256 of the code, the prepared account and the expiry.
 * Not part of the module's API: other modules use {@link StudentClaims}.
 */
@Entity
@Table(name = "student_claim")
public class StudentClaim extends BaseEntity {

    /** Why a code was revoked. */
    public enum RevokeReason { ADMIN, REPLACED }

    @Column(name = "student_id", nullable = false, updatable = false)
    private UUID studentId;

    @Column(name = "code_hash", nullable = false, updatable = false)
    private byte[] codeHash;

    @Column(name = "account_id", nullable = false, updatable = false)
    private UUID accountId;

    @Column(name = "expires_at", nullable = false, updatable = false)
    private Instant expiresAt;

    @Column(name = "revoked_at")
    private Instant revokedAt;

    @Column(name = "revoke_reason", length = 16)
    @Enumerated(EnumType.STRING)
    private RevokeReason revokeReason;

    @Column(name = "revoked_by", length = 100)
    private String revokedBy;

    @Column(name = "created_by", nullable = false, updatable = false, length = 100)
    private String createdBy;

    protected StudentClaim() {
    }

    public StudentClaim(UUID studentId, byte[] codeHash, UUID accountId, Instant expiresAt, String createdBy) {
        this.studentId = Objects.requireNonNull(studentId, "studentId");
        this.codeHash = Objects.requireNonNull(codeHash, "codeHash").clone();
        this.accountId = Objects.requireNonNull(accountId, "accountId");
        this.expiresAt = Objects.requireNonNull(expiresAt, "expiresAt");
        this.createdBy = Objects.requireNonNull(createdBy, "createdBy");
    }

    public UUID getStudentId() {
        return studentId;
    }

    public UUID getAccountId() {
        return accountId;
    }

    public Instant getExpiresAt() {
        return expiresAt;
    }

    public Instant getRevokedAt() {
        return revokedAt;
    }

    public RevokeReason getRevokeReason() {
        return revokeReason;
    }

    public String getCreatedBy() {
        return createdBy;
    }

    public boolean isRevoked() {
        return revokedAt != null;
    }

    public void revoke(RevokeReason reason, String actor, Instant at) {
        if (revokedAt == null) {
            this.revokedAt = at;
            this.revokeReason = Objects.requireNonNull(reason, "reason");
            this.revokedBy = actor;
        }
    }
}
