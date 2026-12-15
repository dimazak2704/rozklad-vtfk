package ua.vtc.rozklad.core.identity.web;

import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;
import ua.vtc.rozklad.core.identity.CurrentUserService;
import ua.vtc.rozklad.core.identity.UserProfile;

/**
 * {@code GET /api/me} (TEACHER, ADMIN or DISPATCHER): who am I, my roles, and which teacher is my account
 * ({@code teacher} is {@code null} without a link).
 */
@RestController
class MeController {

    private final CurrentUserService currentUser;

    MeController(CurrentUserService currentUser) {
        this.currentUser = currentUser;
    }

    @GetMapping("/api/me")
    UserProfile me() {
        return currentUser.profile();
    }
}
