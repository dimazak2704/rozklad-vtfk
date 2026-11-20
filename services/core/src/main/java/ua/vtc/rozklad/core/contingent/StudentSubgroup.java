package ua.vtc.rozklad.core.contingent;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Table;
import java.time.LocalDate;
import java.util.Objects;
import java.util.UUID;
import ua.vtc.rozklad.core.shared.domain.BaseEntity;

/**
 * Subgroup of a student in a group and semester from {@code validFrom} to {@code validTo} (inclusive;
 * {@code null} = to the end of the semester). {@code disciplineId} {@code null} is the default for every
 * split discipline; a row for a discipline overrides it. Rows of one student, semester, group and
 * discipline never overlap (checked by the service under the student's row lock).
 */
@Entity
@Table(name = "student_subgroup")
public class StudentSubgroup extends BaseEntity {

    @Column(name = "student_id", nullable = false, updatable = false)
    private UUID studentId;

    @Column(name = "semester_id", nullable = false, updatable = false)
    private UUID semesterId;

    @Column(name = "group_id", nullable = false, updatable = false)
    private UUID groupId;

    @Column(name = "discipline_id", updatable = false)
    private UUID disciplineId;

    @Column(name = "subgroup_number", nullable = false, updatable = false)
    private int subgroupNumber;

    @Column(name = "valid_from", nullable = false, updatable = false)
    private LocalDate validFrom;

    @Column(name = "valid_to")
    private LocalDate validTo;

    protected StudentSubgroup() {
    }

    public StudentSubgroup(UUID studentId, UUID semesterId, UUID groupId, UUID disciplineId, int subgroupNumber,
                           LocalDate validFrom) {
        if (subgroupNumber < 1) {
            throw new IllegalArgumentException("subgroup number must be >= 1");
        }
        this.studentId = Objects.requireNonNull(studentId, "studentId");
        this.semesterId = Objects.requireNonNull(semesterId, "semesterId");
        this.groupId = Objects.requireNonNull(groupId, "groupId");
        this.disciplineId = disciplineId;
        this.subgroupNumber = subgroupNumber;
        this.validFrom = Objects.requireNonNull(validFrom, "validFrom");
    }

    public UUID getStudentId() {
        return studentId;
    }

    public UUID getSemesterId() {
        return semesterId;
    }

    public UUID getGroupId() {
        return groupId;
    }

    public UUID getDisciplineId() {
        return disciplineId;
    }

    public int getSubgroupNumber() {
        return subgroupNumber;
    }

    public LocalDate getValidFrom() {
        return validFrom;
    }

    public LocalDate getValidTo() {
        return validTo;
    }

    /** Ends the row on {@code lastDay} (inclusive). */
    public void endOn(LocalDate lastDay) {
        if (lastDay.isBefore(validFrom)) {
            throw new IllegalArgumentException("validTo must not be before validFrom");
        }
        this.validTo = lastDay;
    }

    public SubgroupSpan span() {
        return new SubgroupSpan(studentId, disciplineId, subgroupNumber, validFrom, validTo);
    }
}
