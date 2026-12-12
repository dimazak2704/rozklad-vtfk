package ua.vtc.rozklad.core.contingent.internal.account;

import com.fasterxml.jackson.annotation.JsonInclude;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import ua.vtc.rozklad.core.identity.AccountProvisioning.AccountState;

/** DTOs of the student accounts API (lane 1-3a). */
public final class StudentAccountDtos {

    private StudentAccountDtos() {
    }

    /**
     * What a grant does (dry run) or did to one student.
     * <ul>
     *   <li>{@code CREATE}: a new account with the student's e-mail (also re-created when {@code auth} lost it);</li>
     *   <li>{@code LINK}: a student account with this e-mail already exists and gets linked;</li>
     *   <li>{@code ENABLE}: the account was switched off by the lifecycle and is switched on again;</li>
     *   <li>{@code KEEP}: the student already has a working account;</li>
     *   <li>{@code KEEP_DISABLED}: the account is switched off by an admin; a group grant leaves it so;</li>
     *   <li>{@code DISABLE}: the admin switched the account off ({@code DELETE});</li>
     *   <li>{@code NO_EMAIL}: no e-mail in the contingent, nothing to sign in with;</li>
     *   <li>{@code STAFF_EMAIL}: the e-mail belongs to a staff account (DEC-15);</li>
     *   <li>{@code EMAIL_IN_USE}: the e-mail belongs to another student's or a non-student account;</li>
     *   <li>{@code FAILED}: {@code auth} refused the account ({@code problem} has its code).</li>
     * </ul>
     */
    public enum AccountAction {
        CREATE, LINK, ENABLE, KEEP, KEEP_DISABLED, DISABLE, NO_EMAIL, STAFF_EMAIL, EMAIL_IN_USE, FAILED
    }

    /**
     * {@code POST /api/admin/groups/{groupId}/student-accounts?dryRun=}: the group's roster today with one action per
     * student; {@code counts} has every action (zeros included).
     */
    public record GroupAccountsDto(UUID groupId, String groupCode, boolean dryRun, Map<AccountAction, Integer> counts,
                                   List<StudentAccountRowDto> students) {
    }

    /**
     * One student of a group grant.
     *
     * @param accountId the linked account ({@code null} while none is linked, also for a dry-run {@code CREATE})
     * @param problem   the refusal code of {@code auth} for {@code FAILED}, else absent
     */
    public record StudentAccountRowDto(UUID studentId, String lastName, String firstName, String middleName,
                                       String email, UUID accountId, AccountState accountState, AccountAction action,
                                       @JsonInclude(JsonInclude.Include.NON_NULL) String problem) {
    }

    /** {@code GET /api/admin/groups/{groupId}/student-accounts}: the account chips of the group's roster today. */
    public record GroupAccountStatesDto(UUID groupId, String groupCode, List<StudentAccountStateDto> students) {
    }

    public record StudentAccountStateDto(UUID studentId, UUID accountId, AccountState accountState) {
    }

    /**
     * {@code POST|DELETE /api/admin/students/{id}/account}.
     *
     * @param version the student's row version after the change (the link bumps it)
     */
    public record StudentAccountDto(UUID studentId, UUID accountId, AccountState accountState, AccountAction action,
                                    long version) {
    }

    /**
     * {@code GET /api/internal/notify/students/by-account/{accountId}} (SERVICE_NOTIFICATION, lane 1-4a): who the
     * account belongs to, for greeting by first name and the re-check before every send. Fixture
     * {@code testdata/contracts/notify/student-by-account.json}.
     *
     * @param groupId       today's group ({@code null} with {@code groupCode} when the student studies in none)
     * @param enrolled      a membership span covers today
     * @param accountActive core has not switched the account off (admin or lifecycle)
     */
    public record NotifyStudentDto(UUID studentId, UUID accountId, String firstName, UUID groupId, String groupCode,
                                   boolean enrolled, boolean accountActive) {
    }
}
