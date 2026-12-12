package ua.vtc.rozklad.core.curator;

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
 * A curator's excuse (довідка, {@code curator_excuse}, V2_400): the student's absences on the dates, inclusive, are
 * excused (DEC-14). It belongs to the student; the curator of {@link #getGroupId() the group it was entered in} and
 * the admin change it. The note is personal: never logged.
 */
@Entity
@Table(name = "curator_excuse")
public class CuratorExcuse extends BaseEntity {

    public static final int NOTE_MAX = 500;
    /** The longest excuse: a year (a longer absence is academic leave, a contingent order). */
    public static final int MAX_DAYS = 366;

    @Column(name = "student_id", nullable = false, updatable = false)
    private UUID studentId;

    @Column(name = "group_id", nullable = false, updatable = false)
    private UUID groupId;

    @Column(name = "date_from", nullable = false)
    private LocalDate dateFrom;

    @Column(name = "date_to", nullable = false)
    private LocalDate dateTo;

    @Enumerated(EnumType.STRING)
    @Column(name = "reason", nullable = false, length = 16)
    private ExcuseReason reason;

    @Column(name = "note", length = NOTE_MAX)
    private String note;

    @Column(name = "created_by", nullable = false, length = 100, updatable = false)
    private String createdBy;

    @Column(name = "updated_by", nullable = false, length = 100)
    private String updatedBy;

    protected CuratorExcuse() {
    }

    public CuratorExcuse(UUID studentId, UUID groupId, LocalDate from, LocalDate to, ExcuseReason reason,
                         String note, String username) {
        this.studentId = Objects.requireNonNull(studentId, "studentId");
        this.groupId = Objects.requireNonNull(groupId, "groupId");
        this.createdBy = Objects.requireNonNull(username, "username");
        apply(from, to, reason, note, username);
    }

    public void change(LocalDate from, LocalDate to, ExcuseReason reason, String note, String username) {
        apply(from, to, reason, note, username);
    }

    private void apply(LocalDate from, LocalDate to, ExcuseReason reason, String note, String username) {
        Objects.requireNonNull(from, "from");
        Objects.requireNonNull(to, "to");
        if (to.isBefore(from)) {
            throw new IllegalArgumentException("Excuse ends before it starts");
        }
        this.dateFrom = from;
        this.dateTo = to;
        this.reason = Objects.requireNonNull(reason, "reason");
        this.note = note;
        this.updatedBy = Objects.requireNonNull(username, "username");
    }

    public ExcuseRange range() {
        return new ExcuseRange(getId(), studentId, groupId, dateFrom, dateTo, reason);
    }

    public UUID getStudentId() {
        return studentId;
    }

    public UUID getGroupId() {
        return groupId;
    }

    public LocalDate getDateFrom() {
        return dateFrom;
    }

    public LocalDate getDateTo() {
        return dateTo;
    }

    public ExcuseReason getReason() {
        return reason;
    }

    public String getNote() {
        return note;
    }

    public String getCreatedBy() {
        return createdBy;
    }

    public String getUpdatedBy() {
        return updatedBy;
    }

    @Override
    public String toString() {
        // без примітки: вона персональна і не потрапляє в журнали
        return "CuratorExcuse[" + getId() + ", student " + studentId + ", " + dateFrom + "–" + dateTo + "]";
    }
}
