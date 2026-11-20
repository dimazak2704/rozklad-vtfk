package ua.vtc.rozklad.core.contingent;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.Table;
import java.time.LocalDate;
import java.util.Objects;
import java.util.UUID;
import ua.vtc.rozklad.core.shared.domain.BaseEntity;

/** Funding of a student from {@code validFrom} until the next record of the same student. */
@Entity
@Table(name = "student_funding")
public class StudentFunding extends BaseEntity {

    @Column(name = "student_id", nullable = false, updatable = false)
    private UUID studentId;

    @Enumerated(EnumType.STRING)
    @Column(name = "funding", nullable = false, length = 16)
    private Funding funding;

    @Column(name = "valid_from", nullable = false, updatable = false)
    private LocalDate validFrom;

    protected StudentFunding() {
    }

    public StudentFunding(UUID studentId, Funding funding, LocalDate validFrom) {
        this.studentId = Objects.requireNonNull(studentId, "studentId");
        this.validFrom = Objects.requireNonNull(validFrom, "validFrom");
        setFunding(funding);
    }

    public UUID getStudentId() {
        return studentId;
    }

    public Funding getFunding() {
        return funding;
    }

    public void setFunding(Funding funding) {
        this.funding = Objects.requireNonNull(funding, "funding");
    }

    public LocalDate getValidFrom() {
        return validFrom;
    }
}
