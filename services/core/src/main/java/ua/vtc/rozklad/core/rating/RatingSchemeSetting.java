package ua.vtc.rozklad.core.rating;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import jakarta.persistence.Version;
import java.time.Instant;
import java.util.Objects;
import java.util.UUID;
import org.hibernate.annotations.JdbcTypeCode;
import org.hibernate.type.SqlTypes;

/**
 * The stored rating formula ({@code rating_scheme}, V2_300, DEC-31): one row, the {@link RatingScheme} as jsonb,
 * versioned for optimistic locking.
 */
@Entity
@Table(name = "rating_scheme")
public class RatingSchemeSetting {

    /** The only row. */
    public static final UUID ID = UUID.fromString("b3000000-0000-4000-8000-000000000001");

    @Id
    @Column(name = "id", nullable = false, updatable = false)
    private UUID id;

    @JdbcTypeCode(SqlTypes.JSON)
    @Column(name = "config", nullable = false, columnDefinition = "jsonb")
    private String config;

    @Column(name = "updated_by", length = 100)
    private String updatedBy;

    @Column(name = "created_at", nullable = false, updatable = false)
    private Instant createdAt;

    @Column(name = "updated_at", nullable = false)
    private Instant updatedAt;

    @Version
    @Column(name = "version", nullable = false)
    private long version;

    protected RatingSchemeSetting() {
    }

    /** Replaces the formula (JSON of a valid {@link RatingScheme}). */
    public void change(String config, String updatedBy, Instant now) {
        this.config = Objects.requireNonNull(config, "config");
        this.updatedBy = updatedBy;
        this.updatedAt = Objects.requireNonNull(now, "now");
    }

    public UUID getId() {
        return id;
    }

    public String getConfig() {
        return config;
    }

    public String getUpdatedBy() {
        return updatedBy;
    }

    public Instant getUpdatedAt() {
        return updatedAt;
    }

    public long getVersion() {
        return version;
    }
}
