package ua.vtc.rozklad.core.reports.internal;

import java.util.Optional;
import java.util.UUID;

/**
 * The student record linked to a STUDENT account, for the student channel ({@code /api/student/me/documents}).
 * Implemented over {@code contingent.CurrentStudent} (0b-2b): ROADMAP §4.1.3 forbids this lane to depend on a type
 * another lane of the same wave adds, so Integration 0b adds the one-line adapter after merging 0b-2b (handoff).
 * Without an implementation every student request is refused with 403 {@code ACCOUNT_NOT_LINKED_TO_STUDENT}
 * (fail closed).
 */
public interface StudentSelf {

    /** The student linked to the account, or empty when the account is not linked. */
    Optional<UUID> studentIdOf(UUID accountId);
}
