package ua.vtc.rozklad.core.identity.web;

import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;
import ua.vtc.rozklad.core.identity.internal.ActingAdmin;
import ua.vtc.rozklad.core.identity.internal.TeacherAccountService;
import ua.vtc.rozklad.core.identity.internal.TeacherAccountService.TeacherAccountDto;
import ua.vtc.rozklad.core.shared.security.CurrentUser;

/**
 * Account of a teacher: {@code GET} shows the link (ADMIN or DISPATCHER). The changes are ADMIN only:
 * {@code PUT {username}} links an existing account of the sign-in service by username or e-mail (200; 404 teacher,
 * 422 no such / disabled account, 409 taken, 503 sign-in service down), {@code DELETE} removes the link (204). Both
 * first ask {@link ActingAdmin} whether the caller is still an admin (403 otherwise).
 * Invites remain the way to create new accounts.
 */
@RestController
@RequestMapping("/api/admin/teachers/{teacherId}/account")
class AdminTeacherAccountController {

    private final TeacherAccountService accounts;
    private final ActingAdmin actingAdmin;

    AdminTeacherAccountController(TeacherAccountService accounts, ActingAdmin actingAdmin) {
        this.accounts = accounts;
        this.actingAdmin = actingAdmin;
    }

    @GetMapping
    TeacherAccountDto get(@PathVariable UUID teacherId) {
        return accounts.get(teacherId);
    }

    @PutMapping
    TeacherAccountDto link(@PathVariable UUID teacherId, @Valid @RequestBody LinkAccountRequest request,
                           CurrentUser user) {
        actingAdmin.require(user);
        return accounts.link(teacherId, request.username(), user.username());
    }

    @DeleteMapping
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void unlink(@PathVariable UUID teacherId, CurrentUser user) {
        actingAdmin.require(user);
        accounts.unlink(teacherId, user.username());
    }

    record LinkAccountRequest(
            @NotBlank(message = "Вкажіть ім'я користувача або e-mail") @Size(max = 254) String username) {
    }
}
