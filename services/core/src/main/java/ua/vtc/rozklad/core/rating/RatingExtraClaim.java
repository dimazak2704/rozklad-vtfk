package ua.vtc.rozklad.core.rating;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.Table;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.Objects;
import java.util.UUID;
import ua.vtc.rozklad.core.shared.domain.BaseEntity;

/**
 * A student's claim for extra rating points ({@code rating_extra_claim}, V2_303, R-03). The points are copied from
 * the type when the claim is submitted; the semester is the one the achievement date falls in; the group is the one
 * the student studied in on the day of the claim (its curator decides). A decision is final.
 */
@Entity
@Table(name = "rating_extra_claim")
public class RatingExtraClaim extends BaseEntity {

    public static final int TITLE_MAX = 300;
    public static final int NOTE_MAX = 500;

    @Column(name = "student_id", nullable = false, updatable = false)
    private UUID studentId;

    @Column(name = "group_id", nullable = false, updatable = false)
    private UUID groupId;

    @Column(name = "semester_id", nullable = false, updatable = false)
    private UUID semesterId;

    @Column(name = "type_id", nullable = false, updatable = false)
    private UUID typeId;

    @Column(name = "points", nullable = false, updatable = false, precision = 5, scale = 2)
    private BigDecimal points;

    @Column(name = "title", nullable = false, updatable = false, length = TITLE_MAX)
    private String title;

    @Column(name = "achieved_on", nullable = false, updatable = false)
    private LocalDate achievedOn;

    @Enumerated(EnumType.STRING)
    @Column(name = "status", nullable = false, length = 16)
    private ClaimStatus status;

    @Column(name = "decision_note", length = NOTE_MAX)
    private String decisionNote;

    @Column(name = "decided_by", length = 100)
    private String decidedBy;

    @Column(name = "decided_by_account")
    private UUID decidedByAccount;

    @Column(name = "decided_at")
    private Instant decidedAt;

    protected RatingExtraClaim() {
    }

    public RatingExtraClaim(UUID studentId, UUID groupId, UUID semesterId, UUID typeId, BigDecimal points,
                            String title, LocalDate achievedOn) {
        this.studentId = Objects.requireNonNull(studentId, "studentId");
        this.groupId = Objects.requireNonNull(groupId, "groupId");
        this.semesterId = Objects.requireNonNull(semesterId, "semesterId");
        this.typeId = Objects.requireNonNull(typeId, "typeId");
        this.points = Objects.requireNonNull(points, "points");
        this.title = Objects.requireNonNull(title, "title");
        this.achievedOn = Objects.requireNonNull(achievedOn, "achievedOn");
        this.status = ClaimStatus.SUBMITTED;
    }

    /**
     * Decides the claim once.
     *
     * @param note the reason (required for {@link ClaimStatus#REJECTED}) or a comment
     * @throws IllegalStateException the claim is already decided
     */
    public void decide(ClaimStatus decision, String note, String actor, UUID actorAccount, Instant now) {
        if (status != ClaimStatus.SUBMITTED) {
            throw new IllegalStateException("claim " + getId() + " is already " + status);
        }
        if (decision == ClaimStatus.SUBMITTED) {
            throw new IllegalArgumentException("a decision is APPROVED or REJECTED");
        }
        if (decision == ClaimStatus.REJECTED && (note == null || note.isBlank())) {
            throw new IllegalArgumentException("a rejection needs a reason");
        }
        this.status = decision;
        this.decisionNote = note;
        this.decidedBy = actor;
        this.decidedByAccount = actorAccount;
        this.decidedAt = Objects.requireNonNull(now, "now");
    }

    public UUID getStudentId() {
        return studentId;
    }

    public UUID getGroupId() {
        return groupId;
    }

    public UUID getSemesterId() {
        return semesterId;
    }

    public UUID getTypeId() {
        return typeId;
    }

    public BigDecimal getPoints() {
        return points;
    }

    public String getTitle() {
        return title;
    }

    public LocalDate getAchievedOn() {
        return achievedOn;
    }

    public ClaimStatus getStatus() {
        return status;
    }

    public String getDecisionNote() {
        return decisionNote;
    }

    public String getDecidedBy() {
        return decidedBy;
    }

    public UUID getDecidedByAccount() {
        return decidedByAccount;
    }

    public Instant getDecidedAt() {
        return decidedAt;
    }
}
