package ua.vtc.rozklad.core.journal;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Table;
import java.time.LocalDate;
import java.util.Objects;
import java.util.UUID;
import ua.vtc.rozklad.core.shared.domain.BaseEntity;

/**
 * Мітка студента: a STUDENT label put on a student from {@code validFrom} to {@code validTo} ({@code null} = open),
 * either in one gradebook or ({@code gradebookId} {@code null}) in every gradebook of the group.
 */
@Entity
@Table(name = "journal_student_label")
public class JournalStudentLabel extends BaseEntity {

    @Column(name = "student_id", nullable = false, updatable = false)
    private UUID studentId;

    @Column(name = "group_id", nullable = false, updatable = false)
    private UUID groupId;

    @Column(name = "label_id", nullable = false)
    private UUID labelId;

    @Column(name = "gradebook_id", updatable = false)
    private UUID gradebookId;

    @Column(name = "valid_from", nullable = false)
    private LocalDate validFrom;

    @Column(name = "valid_to")
    private LocalDate validTo;

    protected JournalStudentLabel() {
    }

    public JournalStudentLabel(UUID studentId, UUID groupId, UUID gradebookId) {
        this.studentId = Objects.requireNonNull(studentId, "studentId");
        this.groupId = Objects.requireNonNull(groupId, "groupId");
        this.gradebookId = gradebookId;
    }

    public UUID getStudentId() {
        return studentId;
    }

    public UUID getGroupId() {
        return groupId;
    }

    public UUID getLabelId() {
        return labelId;
    }

    public UUID getGradebookId() {
        return gradebookId;
    }

    public LocalDate getValidFrom() {
        return validFrom;
    }

    public LocalDate getValidTo() {
        return validTo;
    }

    public void set(UUID labelId, LocalDate validFrom, LocalDate validTo) {
        if (validTo != null && validTo.isBefore(validFrom)) {
            throw new IllegalArgumentException("validTo must not be before validFrom");
        }
        this.labelId = Objects.requireNonNull(labelId, "labelId");
        this.validFrom = Objects.requireNonNull(validFrom, "validFrom");
        this.validTo = validTo;
    }
}
