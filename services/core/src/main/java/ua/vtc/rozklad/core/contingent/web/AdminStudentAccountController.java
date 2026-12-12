package ua.vtc.rozklad.core.contingent.web;

import jakarta.validation.Valid;
import java.util.UUID;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import ua.vtc.rozklad.core.contingent.internal.StudentAccountLinkService;
import ua.vtc.rozklad.core.contingent.internal.StudentDtos.AccountLinkRequest;
import ua.vtc.rozklad.core.contingent.internal.StudentDtos.StudentDetailDto;
import ua.vtc.rozklad.core.contingent.internal.account.StudentAccountDtos.GroupAccountStatesDto;
import ua.vtc.rozklad.core.contingent.internal.account.StudentAccountDtos.GroupAccountsDto;
import ua.vtc.rozklad.core.contingent.internal.account.StudentAccountDtos.StudentAccountDto;
import ua.vtc.rozklad.core.contingent.internal.account.StudentAccountService;
import ua.vtc.rozklad.core.shared.security.CurrentUser;

/**
 * Student sign-in accounts (ADMIN, {@code SecurityConfig}):
 * <ul>
 *   <li>{@code PUT /api/admin/students/{id}/account} {@code {accountId, version}}: links an existing student account.
 *       409 {@code ACCOUNT_IS_STAFF} / {@code ACCOUNT_LINKED_ELSEWHERE} or a stale version, 422
 *       {@code ACCOUNT_NOT_STUDENT}, 400 for an unknown account;</li>
 *   <li>{@code POST /api/admin/students/{id}/account}: grants the student a Google account by the contingent e-mail
 *       (creates, links or switches on); {@code DELETE} switches it off;</li>
 *   <li>{@code GET /api/admin/groups/{groupId}/student-accounts}: account states of the roster today;</li>
 *   <li>{@code POST /api/admin/groups/{groupId}/student-accounts?dryRun=true|false} (default {@code true}): «Надати
 *       доступ групі», planned or performed.</li>
 * </ul>
 */
@RestController
class AdminStudentAccountController {

    private final StudentAccountLinkService links;
    private final StudentAccountService accounts;

    AdminStudentAccountController(StudentAccountLinkService links, StudentAccountService accounts) {
        this.links = links;
        this.accounts = accounts;
    }

    @PutMapping("/api/admin/students/{id}/account")
    StudentDetailDto link(@PathVariable UUID id, @Valid @RequestBody AccountLinkRequest request, CurrentUser user) {
        return links.link(id, request, user.username());
    }

    @PostMapping("/api/admin/students/{id}/account")
    StudentAccountDto grant(@PathVariable UUID id, CurrentUser user) {
        return accounts.grant(id, user.username());
    }

    @DeleteMapping("/api/admin/students/{id}/account")
    StudentAccountDto revoke(@PathVariable UUID id, CurrentUser user) {
        return accounts.revoke(id, user.username());
    }

    @GetMapping("/api/admin/groups/{groupId}/student-accounts")
    GroupAccountStatesDto groupStates(@PathVariable UUID groupId) {
        return accounts.groupStates(groupId);
    }

    @PostMapping("/api/admin/groups/{groupId}/student-accounts")
    GroupAccountsDto grantGroup(@PathVariable UUID groupId,
                                @RequestParam(defaultValue = "true") boolean dryRun, CurrentUser user) {
        return accounts.grantGroup(groupId, dryRun, user.username());
    }
}
