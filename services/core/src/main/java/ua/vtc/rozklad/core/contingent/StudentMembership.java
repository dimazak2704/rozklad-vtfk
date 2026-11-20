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

/**
 * A span of studies in one group, {@code [validFrom, validTo]} with both dates inclusive; {@code validTo}
 * {@code null} = still in the group. A closed span always has an {@link MembershipEndReason}. Spans of one
 * student never overlap: the service checks it under the student's row lock
 * ({@link StudentRepository#lockById}).
 */
@Entity
@Table(name = "student_membership")
public class StudentMembership extends BaseEntity {

    @Column(name = "student_id", nullable = false, updatable = false)
    private UUID studentId;

    @Column(name = "group_id", nullable = false, updatable = false)
    private UUID groupId;

    @Column(name = "valid_from", nullable = false, updatable = false)
    private LocalDate validFrom;

    @Column(name = "valid_to")
    private LocalDate validTo;

    @Enumerated(EnumType.STRING)
    @Column(name = "reason", nullable = false, length = 16, updatable = false)
    private MembershipReason reason;

    @Enumerated(EnumType.STRING)
    @Column(name = "end_reason", length = 16)
    private MembershipEndReason endReason;

    @Column(name = "order_ref", length = 100, updatable = false)
    private String orderRef;

    @Column(name = "end_order_ref", length = 100)
    private String endOrderRef;

    protected StudentMembership() {
    }

    public StudentMembership(UUID studentId, UUID groupId, LocalDate validFrom, MembershipReason reason,
                             String orderRef) {
        this.studentId = Objects.requireNonNull(studentId, "studentId");
        this.groupId = Objects.requireNonNull(groupId, "groupId");
        this.validFrom = Objects.requireNonNull(validFrom, "validFrom");
        this.reason = Objects.requireNonNull(reason, "reason");
        this.orderRef = orderRef;
    }

    public UUID getStudentId() {
        return studentId;
    }

    public UUID getGroupId() {
        return groupId;
    }

    public LocalDate getValidFrom() {
        return validFrom;
    }

    public LocalDate getValidTo() {
        return validTo;
    }

    public MembershipReason getReason() {
        return reason;
    }

    public MembershipEndReason getEndReason() {
        return endReason;
    }

    public String getOrderRef() {
        return orderRef;
    }

    public String getEndOrderRef() {
        return endOrderRef;
    }

    /** Ends the span on {@code lastDay} (inclusive); {@code null} with a {@code null} reason reopens it. */
    public void close(LocalDate lastDay, MembershipEndReason endReason, String endOrderRef) {
        if ((lastDay == null) != (endReason == null)) {
            throw new IllegalArgumentException("a closed span needs an end reason, an open one has none");
        }
        if (lastDay != null && lastDay.isBefore(validFrom)) {
            throw new IllegalArgumentException("validTo must not be before validFrom");
        }
        this.validTo = lastDay;
        this.endReason = endReason;
        this.endOrderRef = lastDay == null ? null : endOrderRef;
    }

    public boolean covers(LocalDate date) {
        return !date.isBefore(validFrom) && (validTo == null || !date.isAfter(validTo));
    }

    public MembershipSpan span() {
        return new MembershipSpan(getId(), studentId, groupId, validFrom, validTo, reason, endReason);
    }
}
