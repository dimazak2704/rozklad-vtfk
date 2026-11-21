package ua.vtc.rozklad.core.reports.internal;

import java.util.Optional;
import java.util.UUID;
import org.springframework.stereotype.Component;
import ua.vtc.rozklad.core.contingent.ContingentQueries;
import ua.vtc.rozklad.core.contingent.StudentRef;

/** {@link StudentSelf} over the contingent's account link ({@code student.account_id}). */
@Component
class ContingentStudentSelf implements StudentSelf {

    private final ContingentQueries contingent;

    ContingentStudentSelf(ContingentQueries contingent) {
        this.contingent = contingent;
    }

    @Override
    public Optional<UUID> studentIdOf(UUID accountId) {
        return contingent.studentByAccount(accountId).map(StudentRef::id);
    }
}
