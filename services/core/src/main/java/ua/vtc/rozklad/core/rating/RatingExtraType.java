package ua.vtc.rozklad.core.rating;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Table;
import java.math.BigDecimal;
import java.util.Objects;
import ua.vtc.rozklad.core.shared.domain.BaseEntity;

/**
 * One kind of achievement that earns extra rating points ({@code rating_extra_type}, V2_303, R-03). Never deleted:
 * claims refer to it, so a type taken off the list becomes inactive.
 */
@Entity
@Table(name = "rating_extra_type")
public class RatingExtraType extends BaseEntity {

    public static final int NAME_MAX = 200;
    public static final int DESCRIPTION_MAX = 500;

    @Column(name = "name", nullable = false, length = NAME_MAX)
    private String name;

    @Column(name = "description", length = DESCRIPTION_MAX)
    private String description;

    @Column(name = "points", nullable = false, precision = 5, scale = 2)
    private BigDecimal points;

    @Column(name = "evidence_required", nullable = false)
    private boolean evidenceRequired;

    @Column(name = "active", nullable = false)
    private boolean active;

    @Column(name = "position", nullable = false)
    private int position;

    protected RatingExtraType() {
    }

    public RatingExtraType(String name, String description, BigDecimal points, boolean evidenceRequired,
                           boolean active, int position) {
        change(name, description, points, evidenceRequired, active, position);
    }

    public void change(String name, String description, BigDecimal points, boolean evidenceRequired, boolean active,
                       int position) {
        this.name = Objects.requireNonNull(name, "name");
        this.description = description;
        this.points = Objects.requireNonNull(points, "points");
        this.evidenceRequired = evidenceRequired;
        this.active = active;
        this.position = position;
    }

    /** Takes the type off the list; its claims keep it. */
    public void deactivate(int position) {
        this.active = false;
        this.position = position;
    }

    public String getName() {
        return name;
    }

    public String getDescription() {
        return description;
    }

    public BigDecimal getPoints() {
        return points;
    }

    public boolean isEvidenceRequired() {
        return evidenceRequired;
    }

    public boolean isActive() {
        return active;
    }

    public int getPosition() {
        return position;
    }
}
