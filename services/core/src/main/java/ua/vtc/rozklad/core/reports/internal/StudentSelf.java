package ua.vtc.rozklad.core.reports.internal;

import java.util.Optional;
import java.util.UUID;

/**
 * The student record linked to a STUDENT account, for the student channel ({@code /api/student/me/documents}).
 * Implemented by {@link ContingentStudentSelf} over {@code ContingentQueries.studentByAccount}. An unlinked account
 * is refused with 403 {@code ACCOUNT_NOT_LINKED_TO_STUDENT} (fail closed).
 */
public interface StudentSelf {

    /** The student linked to the account, or empty when the account is not linked. */
    Optional<UUID> studentIdOf(UUID accountId);
}
