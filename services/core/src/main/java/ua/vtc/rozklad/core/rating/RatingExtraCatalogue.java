package ua.vtc.rozklad.core.rating;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.time.Instant;
import java.util.Objects;
import java.util.UUID;

/**
 * The extra-points catalogue as a whole ({@code rating_extra_catalogue}, V2_303, DEC-31): one row that carries the
 * version of the whole list of achievement types (a PUT of the list names it) and the claim window.
 */
@Entity
@Table(name = "rating_extra_catalogue")
public class RatingExtraCatalogue {

    /** The only row. */
    public static final UUID ID = UUID.fromString("b3000000-0000-4000-8000-000000000002");

    @Id
    @Column(name = "id", nullable = false, updatable = false)
    private UUID id;

    @Column(name = "claim_window_days", nullable = false)
    private int claimWindowDays;

    @Column(name = "updated_by", length = 100)
    private String updatedBy;

    @Column(name = "created_at", nullable = false, updatable = false)
    private Instant createdAt;

    @Column(name = "updated_at", nullable = false)
    private Instant updatedAt;

    /** Bumped by {@link #change} once per PUT (callers hold the row lock), not by JPA: types change too. */
    @Column(name = "version", nullable = false)
    private long version;

    protected RatingExtraCatalogue() {
    }

    /** Marks a change of the list: the version grows by one even when only the types changed. */
    public void change(int claimWindowDays, String updatedBy, Instant now) {
        this.version++;
        this.claimWindowDays = claimWindowDays;
        this.updatedBy = updatedBy;
        this.updatedAt = Objects.requireNonNull(now, "now");
    }

    public UUID getId() {
        return id;
    }

    /** Days after the semester's last day while claims for it are accepted. */
    public int getClaimWindowDays() {
        return claimWindowDays;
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
