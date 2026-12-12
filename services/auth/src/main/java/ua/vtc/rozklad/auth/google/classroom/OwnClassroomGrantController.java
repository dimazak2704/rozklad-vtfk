package ua.vtc.rozklad.auth.google.classroom;

import jakarta.servlet.http.HttpServletRequest;
import java.util.Collection;
import java.util.UUID;
import org.springframework.http.ProblemDetail;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import ua.vtc.rozklad.auth.account.Roles;

/**
 * One's own Google Classroom grant, for the profile ({@code components/profile/ClassroomGrant.tsx}). Behind the
 * person chain of {@code OwnAccountSecurityConfig} (bearer JWT of this service, an account id as {@code sub}); a
 * student gets 403 {@code classroom-staff-only}.
 * <ul>
 *   <li>{@code GET /api/account/google-classroom} → {@link ClassroomGrants.Status};</li>
 *   <li>{@code POST /api/account/google-classroom/start {returnTo}} → {@code {authorizationUrl}}: the SPA sends the
 *       browser there; the consent is bound to the browser's sign-in session (the cookie comes along,
 *       {@code credentials: 'include'});</li>
 *   <li>{@code DELETE /api/account/google-classroom} → {@code {revokedAtGoogle}}: deletes the grant and revokes it at
 *       Google; repeating it is harmless.</li>
 * </ul>
 * There is no whole-row PUT here (the grant changes only through Google's consent), so no {@code version} is taken.
 */
@RestController
@RequestMapping("/api/account/google-classroom")
class OwnClassroomGrantController {

    private final ClassroomGrants grants;

    OwnClassroomGrantController(ClassroomGrants grants) {
        this.grants = grants;
    }

    @GetMapping
    ClassroomGrants.Status status(@AuthenticationPrincipal Jwt jwt) {
        return grants.status(staff(jwt));
    }

    @PostMapping("/start")
    StartResponse start(@AuthenticationPrincipal Jwt jwt, @RequestBody(required = false) StartRequest request,
            HttpServletRequest http) {
        UUID accountId = staff(jwt);
        ClassroomGrants.Started started = grants.start(accountId, request == null ? null : request.returnTo());
        started.pending().remember(http.getSession(true));
        return new StartResponse(started.authorizationUrl());
    }

    @DeleteMapping
    ClassroomGrants.Disconnected disconnect(@AuthenticationPrincipal Jwt jwt) {
        return grants.disconnect(staff(jwt));
    }

    @ExceptionHandler(ClassroomGrantRefusal.class)
    ResponseEntity<ProblemDetail> refused(ClassroomGrantRefusal refused) {
        return refused.toResponse();
    }

    /** The account id of a TEACHER or ADMIN token; a student-only token is refused. */
    private static UUID staff(Jwt jwt) {
        Object roles = jwt.getClaim("roles");
        if (!(roles instanceof Collection<?> list) || !Roles.anyStaff(list)) {
            throw new ClassroomGrantRefusal(ClassroomGrantRefusal.Problem.STAFF_ONLY);
        }
        return UUID.fromString(jwt.getSubject());
    }

    /** @param returnTo the SPA address to come back to (the current page); the profile when absent or foreign */
    record StartRequest(String returnTo) {
    }

    record StartResponse(String authorizationUrl) {
    }
}
