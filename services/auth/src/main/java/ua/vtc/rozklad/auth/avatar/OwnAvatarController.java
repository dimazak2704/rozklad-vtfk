package ua.vtc.rozklad.auth.avatar;

import java.net.URI;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * One's own avatar, for any person signed in to the SPA (staff and students; chain of
 * {@code ua.vtc.rozklad.auth.selfservice.OwnAccountSecurityConfig}): {@code GET /api/account/avatar},
 * {@code PUT /api/account/avatar/visibility} with {@code {hidden, version}} (optimistic lock on the avatar version,
 * 409 when stale) and {@code DELETE /api/account/avatar}. Problems carry {@code type urn:rozklad:auth:<code>}, the
 * same {@code code} and a Ukrainian {@code detail}.
 */
@RestController
@RequestMapping("/api/account/avatar")
class OwnAvatarController {

    static final String PROBLEM_BASE = "urn:rozklad:auth:";

    private final AvatarService avatars;

    OwnAvatarController(AvatarService avatars) {
        this.avatars = avatars;
    }

    @GetMapping
    AvatarService.OwnAvatar own(@AuthenticationPrincipal Jwt jwt) {
        return avatars.own(accountId(jwt));
    }

    @PutMapping("/visibility")
    AvatarService.OwnAvatar visibility(@AuthenticationPrincipal Jwt jwt,
            @RequestBody(required = false) VisibilityRequest request) {
        VisibilityRequest body = request == null ? new VisibilityRequest(null, null) : request;
        return avatars.setHidden(accountId(jwt), body.hidden(), body.version());
    }

    @DeleteMapping
    AvatarService.OwnAvatar delete(@AuthenticationPrincipal Jwt jwt) {
        return avatars.delete(accountId(jwt));
    }

    @ExceptionHandler(AvatarRefusal.class)
    ResponseEntity<ProblemDetail> refused(AvatarRefusal refused) {
        AvatarRefusal.Problem kind = refused.problem();
        HttpStatus status = HttpStatus.valueOf(kind.status());
        ProblemDetail problem = ProblemDetail.forStatusAndDetail(status, kind.detail());
        problem.setType(URI.create(PROBLEM_BASE + kind.code()));
        problem.setProperty("code", kind.code());
        return ResponseEntity.status(status).body(problem);
    }

    /** The chain lets only tokens whose {@code sub} is an account id through. */
    private static UUID accountId(Jwt jwt) {
        return UUID.fromString(jwt.getSubject());
    }

    /** {@code {hidden, version}}. */
    record VisibilityRequest(Boolean hidden, Long version) {
    }
}
