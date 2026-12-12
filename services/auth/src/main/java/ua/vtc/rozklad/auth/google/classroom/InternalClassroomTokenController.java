package ua.vtc.rozklad.auth.google.classroom;

import java.util.UUID;
import org.springframework.http.CacheControl;
import org.springframework.http.ProblemDetail;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;

/**
 * {@code POST /auth/internal/google/classroom-token {accountId}} → {@code {accessToken, expiresAt}} (ROADMAP 3-8a/3-8c
 * contract, fixture {@code testdata/contracts/auth/classroom-token.json}): a short-lived Google access token of the
 * teacher's own Classroom grant for core's {@code teacher} provider. Never the refresh token. Only core's service
 * token ({@code sub = rozklad-core}, role {@code SERVICE_CORE}; {@link ClassroomGrantSecurityConfig}).
 * <p>
 * Problems: 409 {@code classroom-not-connected} (no grant, or the account is no longer an active teacher), 409
 * {@code classroom-reconnect} (Google revoked it), 503 {@code google-unavailable}, 502 {@code google-rejected},
 * 503 {@code classroom-grant-unavailable} (not configured here), 400 {@code invalid-request}.
 */
@RestController
class InternalClassroomTokenController {

    private final ClassroomGrants grants;

    InternalClassroomTokenController(ClassroomGrants grants) {
        this.grants = grants;
    }

    @PostMapping("/internal/google/classroom-token")
    ResponseEntity<ClassroomGrants.AccessToken> token(@RequestBody(required = false) TokenRequest request) {
        if (request == null || request.accountId() == null) {
            throw new ClassroomGrantRefusal(ClassroomGrantRefusal.Problem.INVALID_REQUEST);
        }
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(grants.accessToken(request.accountId()));
    }

    @ExceptionHandler(ClassroomGrantRefusal.class)
    ResponseEntity<ProblemDetail> refused(ClassroomGrantRefusal refused) {
        return refused.toResponse();
    }

    @ExceptionHandler(HttpMessageNotReadableException.class)
    ResponseEntity<ProblemDetail> malformed(HttpMessageNotReadableException malformed) {
        return new ClassroomGrantRefusal(ClassroomGrantRefusal.Problem.INVALID_REQUEST).toResponse();
    }

    record TokenRequest(UUID accountId) {
    }
}
