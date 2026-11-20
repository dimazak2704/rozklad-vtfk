package ua.vtc.rozklad.core.contingent;

import java.util.Optional;
import java.util.UUID;

/**
 * The student behind the current request: the caller has the role STUDENT and its account is linked to a student
 * ({@code student.account_id}). Student self-service ({@code /api/student/**}) scopes every read with
 * {@link #requireStudentId()}, so a student only ever sees their own data.
 */
public interface CurrentStudent {

    /** Stable {@code code} of the 403 when a STUDENT token has no linked student. */
    String NOT_LINKED = "ACCOUNT_NOT_LINKED_TO_STUDENT";

    /**
     * The linked student; empty for a guest, a caller without the role STUDENT (staff and services are never
     * students, DEC-15) or a student account that no student is linked to.
     */
    Optional<StudentRef> current();

    /**
     * The id of the linked student.
     *
     * @throws org.springframework.security.authentication.AuthenticationCredentialsNotFoundException → 401 without a
     *         caller
     * @throws org.springframework.web.ErrorResponseException 403 with {@code code} {@value #NOT_LINKED} when the
     *         caller is not a student or no student is linked to the account
     */
    UUID requireStudentId();
}
