package ua.vtc.rozklad.core.contingent.web;

import jakarta.validation.Valid;
import java.util.UUID;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;
import ua.vtc.rozklad.core.contingent.internal.StudentAccountLinkService;
import ua.vtc.rozklad.core.contingent.internal.StudentDtos.AccountLinkRequest;
import ua.vtc.rozklad.core.contingent.internal.StudentDtos.StudentDetailDto;
import ua.vtc.rozklad.core.shared.security.CurrentUser;

/**
 * {@code PUT /api/admin/students/{id}/account} {@code {accountId, version}}: links an existing student account to the
 * student (ADMIN, {@code SecurityConfig}). 409 {@code ACCOUNT_IS_STAFF} / {@code ACCOUNT_LINKED_ELSEWHERE} or a stale
 * version, 422 {@code ACCOUNT_NOT_STUDENT}, 400 for an unknown account.
 */
@RestController
class AdminStudentAccountController {

    private final StudentAccountLinkService links;

    AdminStudentAccountController(StudentAccountLinkService links) {
        this.links = links;
    }

    @PutMapping("/api/admin/students/{id}/account")
    StudentDetailDto link(@PathVariable UUID id, @Valid @RequestBody AccountLinkRequest request, CurrentUser user) {
        return links.link(id, request, user.username());
    }
}
