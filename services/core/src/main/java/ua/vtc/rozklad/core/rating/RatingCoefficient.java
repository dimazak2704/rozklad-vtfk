package ua.vtc.rozklad.core.rating;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Table;
import java.math.BigDecimal;
import java.util.Objects;
import java.util.UUID;
import ua.vtc.rozklad.core.shared.domain.BaseEntity;

/**
 * The rating coefficient of a discipline in one semester for one specialty and course ({@code rating_coefficient},
 * V2_301). A discipline without a row weighs {@link RatingCoefficients#DEFAULT}. Each row has its own version.
 */
@Entity
@Table(name = "rating_coefficient")
public class RatingCoefficient extends BaseEntity {

    @Column(name = "semester_id", nullable = false, updatable = false)
    private UUID semesterId;

    @Column(name = "specialty_id", nullable = false, updatable = false)
    private UUID specialtyId;

    @Column(name = "course", nullable = false, updatable = false)
    private int course;

    @Column(name = "discipline_id", nullable = false, updatable = false)
    private UUID disciplineId;

    @Column(name = "coefficient", nullable = false, precision = 6, scale = 3)
    private BigDecimal coefficient;

    @Column(name = "updated_by", length = 100)
    private String updatedBy;

    protected RatingCoefficient() {
    }

    public RatingCoefficient(UUID semesterId, UUID specialtyId, int course, UUID disciplineId,
                             BigDecimal coefficient, String updatedBy) {
        this.semesterId = Objects.requireNonNull(semesterId, "semesterId");
        this.specialtyId = Objects.requireNonNull(specialtyId, "specialtyId");
        this.course = course;
        this.disciplineId = Objects.requireNonNull(disciplineId, "disciplineId");
        change(coefficient, updatedBy);
    }

    public void change(BigDecimal coefficient, String updatedBy) {
        this.coefficient = Objects.requireNonNull(coefficient, "coefficient");
        this.updatedBy = updatedBy;
    }

    public UUID getSemesterId() {
        return semesterId;
    }

    public UUID getSpecialtyId() {
        return specialtyId;
    }

    public int getCourse() {
        return course;
    }

    public UUID getDisciplineId() {
        return disciplineId;
    }

    public BigDecimal getCoefficient() {
        return coefficient;
    }

    public String getUpdatedBy() {
        return updatedBy;
    }
}
