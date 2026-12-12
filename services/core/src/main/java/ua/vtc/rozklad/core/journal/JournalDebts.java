package ua.vtc.rozklad.core.journal;

import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.Objects;
import java.util.UUID;

/**
 * Academic debts of the journal for other modules (lane 3-1a, J-04; DEC-03, DEC-23): opened when a statement of a
 * discipline with an exam or a credit is closed, liquidated by a retake. Ids only; the caller does its own access
 * check. Lists are ordered by the debt's opening, then gradebook, then student.
 */
public interface JournalDebts {

    /** Every debt recorded in the group's gradebooks, any semester (one statement). */
    List<Debt> debtsOfGroup(UUID groupId);

    /** Every debt of the student, any group or semester (one statement). */
    List<Debt> debtsOfStudent(UUID studentId);

    /**
     * Sets or clears ({@code dueDate} {@code null}) the retake deadline of an open debt.
     *
     * @param version the debt's version the caller saw
     * @return the debt after the change
     * @throws ua.vtc.rozklad.core.shared.error.NotFoundException for an unknown debt
     * @throws org.springframework.dao.OptimisticLockingFailureException 409 for a stale version
     * @throws ua.vtc.rozklad.core.shared.error.BusinessRuleException 422 {@code DEBT_LIQUIDATED} for a liquidated
     *         debt, {@code DEBT_DUE_BEFORE_OPENING} for a date before the debt was opened
     */
    Debt setDueDate(UUID debtId, LocalDate dueDate, long version);

    enum Status {
        OPEN,
        LIQUIDATED
    }

    /** Why the debt was opened. */
    enum Reason {
        /** An unsatisfactory final (exam, or no semester control). */
        UNSATISFACTORY,
        /** «нз»: a credit not passed. */
        NOT_CREDITED,
        /** «на»: not certified. */
        NOT_CERTIFIED
    }

    /**
     * One debt.
     *
     * @param gradeAtClose     the final when the statement was closed ({@code null}: not certified)
     * @param attempts         retakes taken so far (failed ones included)
     * @param lastAttemptGrade the grade of the latest retake ({@code null}: none)
     * @param liquidatedGrade  the retake grade that liquidated it ({@code null}: open)
     * @param liquidatedOn     the date of that retake
     */
    record Debt(UUID id, UUID gradebookId, UUID semesterId, UUID groupId, UUID disciplineId, UUID studentId,
                Status status, Reason reason, JournalFinals.Control control, GradeScale scale, Integer gradeAtClose,
                Instant openedAt, LocalDate dueDate, int attempts, Integer lastAttemptGrade,
                Integer liquidatedGrade, LocalDate liquidatedOn, long version) {

        public Debt {
            Objects.requireNonNull(id, "id");
            Objects.requireNonNull(gradebookId, "gradebookId");
            Objects.requireNonNull(studentId, "studentId");
            Objects.requireNonNull(status, "status");
            Objects.requireNonNull(reason, "reason");
        }
    }
}
