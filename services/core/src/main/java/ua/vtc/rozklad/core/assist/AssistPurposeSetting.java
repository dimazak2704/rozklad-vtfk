package ua.vtc.rozklad.core.assist;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import jakarta.persistence.Version;
import java.time.Instant;
import java.util.Objects;

/**
 * The switch of one AI purpose ({@code assist_purpose_setting}, V2_701, DEC-31): seeded with the DEC-10 defaults,
 * changed by the admin, versioned for optimistic locking.
 */
@Entity
@Table(name = "assist_purpose_setting")
public class AssistPurposeSetting {

    @Id
    @Enumerated(EnumType.STRING)
    @Column(name = "purpose", nullable = false, length = 40, updatable = false)
    private AssistPurpose purpose;

    @Column(name = "enabled", nullable = false)
    private boolean enabled;

    @Column(name = "updated_at", nullable = false)
    private Instant updatedAt;

    @Column(name = "updated_by", length = 100)
    private String updatedBy;

    /** {@code null} until the row is saved, so Spring Data inserts a purpose that has no row yet. */
    @Version
    @Column(name = "version", nullable = false)
    private Long version;

    protected AssistPurposeSetting() {
    }

    /** A purpose without a row (added to the enum after V2_701): its default, not saved yet. */
    public AssistPurposeSetting(AssistPurpose purpose, Instant now) {
        this.purpose = Objects.requireNonNull(purpose, "purpose");
        this.enabled = purpose.defaultEnabled();
        this.updatedAt = Objects.requireNonNull(now, "now");
    }

    public void change(boolean enabled, String updatedBy, Instant now) {
        this.enabled = enabled;
        this.updatedBy = updatedBy;
        this.updatedAt = Objects.requireNonNull(now, "now");
    }

    public AssistPurpose getPurpose() {
        return purpose;
    }

    public boolean isEnabled() {
        return enabled;
    }

    public Instant getUpdatedAt() {
        return updatedAt;
    }

    public String getUpdatedBy() {
        return updatedBy;
    }

    /** {@code false} for a purpose shown with its default because it has no row yet. */
    public boolean isStored() {
        return version != null;
    }

    /** 0 for a purpose without a row. */
    public long getVersion() {
        return version == null ? 0 : version;
    }
}
