package ua.vtc.rozklad.core.contingent.internal;

import jakarta.validation.Valid;
import jakarta.validation.constraints.Email;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
import ua.vtc.rozklad.core.catalog.DisciplineRef;
import ua.vtc.rozklad.core.catalog.GroupRef;
import ua.vtc.rozklad.core.contingent.Funding;
import ua.vtc.rozklad.core.contingent.MembershipEndReason;
import ua.vtc.rozklad.core.contingent.MembershipReason;
import ua.vtc.rozklad.core.contingent.StudentStatus;

/** DTOs of the admin student API. */
public final class StudentDtos {

    public static final String EMAIL_MESSAGE = "Некоректна адреса e-mail.";
    public static final int MAX_SUBGROUP_NUMBER = 9;
    public static final int MAX_ASSIGNMENTS = 500;
    public static final int MAX_PASTE_LENGTH = 100_000;

    private StudentDtos() {
    }

    /**
     * A student with the state on the requested date ({@code on}, today by default): {@code status}, the
     * {@code group} they study in (or {@code null}) and the {@code funding} in effect (or {@code null}).
     * {@code accountId} is the linked sign-in account (or {@code null}).
     */
    public record StudentDto(
            UUID id,
            String lastName,
            String firstName,
            String middleName,
            String fullName,
            String shortName,
            String recordBookNo,
            String email,
            boolean needsReview,
            String note,
            StudentStatus status,
            GroupRef group,
            Funding funding,
            UUID accountId,
            long version) {
    }

    /** The student and the whole history: memberships and funding by date, subgroup assignments. */
    public record StudentDetailDto(
            StudentDto student,
            List<MembershipDto> memberships,
            List<FundingDto> funding,
            List<SubgroupAssignmentDto> subgroups) {
    }

    /** A membership span; {@code validTo} {@code null} = still in the group. */
    public record MembershipDto(
            UUID id,
            GroupRef group,
            LocalDate validFrom,
            LocalDate validTo,
            MembershipReason reason,
            MembershipEndReason endReason,
            String orderRef,
            String endOrderRef) {
    }

    public record FundingDto(UUID id, Funding funding, LocalDate validFrom) {
    }

    /** {@code discipline} {@code null} = the default for every split discipline; {@code validTo} {@code null} = to the end of the semester. */
    public record SubgroupAssignmentDto(
            UUID id,
            UUID studentId,
            UUID semesterId,
            GroupRef group,
            DisciplineRef discipline,
            int subgroupNumber,
            LocalDate validFrom,
            LocalDate validTo) {
    }

    /** A member of a group on a date: the student and the membership span that covers the date. */
    public record GroupStudentDto(StudentDto student, MembershipDto membership) {
    }

    public record StudentRequest(
            @NotBlank @Size(max = 100) String lastName,
            @NotBlank @Size(max = 100) String firstName,
            @Size(max = 100) String middleName,
            @Size(max = 32) String recordBookNo,
            @Email(message = EMAIL_MESSAGE) @Size(max = 254) String email,
            Boolean needsReview,
            @Size(max = 500) String note,
            Long version) {
    }

    /**
     * {@code PUT /api/admin/students/{id}/account}: links an existing student account of {@code auth} to the student;
     * {@code version} is the student's version the admin saw.
     */
    public record AccountLinkRequest(
            @NotNull(message = "Вкажіть обліковий запис.") UUID accountId,
            @NotNull(message = "Вкажіть версію запису студента.") Long version) {
    }

    /** A new student enrolled in the group from {@code enrolledOn}, with the funding from that date. */
    public record GroupStudentRequest(
            @NotBlank @Size(max = 100) String lastName,
            @NotBlank @Size(max = 100) String firstName,
            @Size(max = 100) String middleName,
            @Size(max = 32) String recordBookNo,
            @Email(message = EMAIL_MESSAGE) @Size(max = 254) String email,
            @Size(max = 500) String note,
            @NotNull LocalDate enrolledOn,
            Funding funding,
            @Size(max = 100) String orderRef) {

        StudentRequest student() {
            return new StudentRequest(lastName, firstName, middleName, recordBookNo, email, null, note, null);
        }
    }

    /**
     * {@code date} is the first day of the new state: a transfer from 01.02 ends the old span on 31.01. {@code groupId}
     * is required by ENROLL, TRANSFER and RETURN.
     */
    public record MembershipChangeRequest(
            @NotNull MembershipAction action,
            UUID groupId,
            @NotNull LocalDate date,
            @Size(max = 100) String orderRef) {
    }

    /** Funding from {@code validFrom}; a record on the same date is replaced. */
    public record FundingRequest(@NotNull Funding funding, @NotNull LocalDate validFrom) {
    }

    /**
     * Subgroups of the group's students in a semester from {@code from} (the semester's start by default) on.
     * An item with {@code subgroupNumber} {@code null} removes the student from the split from that date.
     */
    public record SubgroupAssignmentRequest(
            LocalDate from,
            @NotEmpty @Size(max = MAX_ASSIGNMENTS) List<@Valid @NotNull SubgroupAssignmentItem> items) {
    }

    /** {@code disciplineId} {@code null} = the default for every split discipline. */
    public record SubgroupAssignmentItem(
            @NotNull UUID studentId,
            UUID disciplineId,
            @Min(1) @Max(MAX_SUBGROUP_NUMBER) Integer subgroupNumber) {
    }

    /**
     * A paste from Sheets ({@link StudentTsv}) for one group: students are matched by record book number, e-mail
     * or the same name in the group, the others are created and enrolled from {@code enrolledOn}. A subgroup
     * column needs a semester: {@code semesterId}, or the semester containing {@code enrolledOn}.
     */
    public record BulkRequest(
            @NotNull UUID groupId,
            @NotNull LocalDate enrolledOn,
            UUID semesterId,
            @Size(max = 100) String orderRef,
            @NotBlank @Size(max = MAX_PASTE_LENGTH) String text) {
    }

    public enum BulkAction {
        CREATE,
        UPDATE,
        UNCHANGED,
        ERROR
    }

    public record BulkErrorDto(String column, String message) {
    }

    /**
     * One pasted row: what the run did or would do. {@code studentId} is {@code null} for a new student in a dry
     * run and for a row with errors; {@code changes} lists the updates in Ukrainian.
     */
    public record BulkRowDto(
            int line,
            BulkAction action,
            UUID studentId,
            String lastName,
            String firstName,
            String middleName,
            String recordBookNo,
            String email,
            Funding funding,
            Integer subgroup,
            List<String> changes,
            List<BulkErrorDto> errors) {
    }

    /** {@code canApply} is {@code false} when some row has errors: the real run would save nothing (422). */
    public record BulkResult(
            boolean dryRun,
            boolean canApply,
            GroupRef group,
            LocalDate enrolledOn,
            int created,
            int updated,
            int unchanged,
            int errors,
            List<BulkRowDto> rows) {
    }
}
