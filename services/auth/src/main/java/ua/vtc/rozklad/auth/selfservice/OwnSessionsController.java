package ua.vtc.rozklad.auth.selfservice;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpSession;
import java.net.URI;
import java.util.List;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.method.annotation.MethodArgumentTypeMismatchException;
import ua.vtc.rozklad.auth.session.SessionRefusal;
import ua.vtc.rozklad.auth.session.SignInSessions;

/**
 * One's own sign-in sessions and sign-ins (P-05), for every person signed in to the SPA ({@link
 * OwnAccountSecurityConfig}): {@code GET /api/account/sessions}, {@code DELETE /api/account/sessions/{id}},
 * {@code POST /api/account/sessions/revoke-others} and {@code GET /api/account/sign-ins}. The browser's sign-in
 * cookie (path {@code /auth}) comes along with these calls, which tells which session is the current one; it is
 * never ended here (sign-out does that).
 */
@RestController
@RequestMapping("/api/account")
class OwnSessionsController {

    private final SignInSessions sessions;
    private final OwnSignInHistory history;

    OwnSessionsController(SignInSessions sessions, OwnSignInHistory history) {
        this.sessions = sessions;
        this.history = history;
    }

    @GetMapping("/sessions")
    SignInSessions.Overview list(@AuthenticationPrincipal Jwt jwt, HttpServletRequest http) {
        return sessions.list(accountId(jwt), currentSessionId(http));
    }

    @DeleteMapping("/sessions/{id}")
    ResponseEntity<Void> revoke(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID id, HttpServletRequest http) {
        sessions.revoke(accountId(jwt), id, currentSessionId(http));
        return ResponseEntity.noContent().build();
    }

    @PostMapping("/sessions/revoke-others")
    RevokedOthers revokeOthers(@AuthenticationPrincipal Jwt jwt, HttpServletRequest http) {
        int ended = sessions.revokeOthers(accountId(jwt), currentSessionId(http));
        return new RevokedOthers(ended, sessions.accessTokenTtlSeconds());
    }

    @GetMapping("/sign-ins")
    SignIns signIns(@AuthenticationPrincipal Jwt jwt, @RequestParam(required = false) Integer limit) {
        return new SignIns(history.recent(accountId(jwt), limit));
    }

    @ExceptionHandler(SessionRefusal.class)
    ResponseEntity<ProblemDetail> refused(SessionRefusal refused) {
        SessionRefusal.Problem kind = refused.problem();
        return problem(HttpStatus.valueOf(kind.status()), kind.code(), kind.detail());
    }

    /** A session id or limit that is not well-formed: the same 404 / 400 a client can show. */
    @ExceptionHandler(MethodArgumentTypeMismatchException.class)
    ResponseEntity<ProblemDetail> malformed(MethodArgumentTypeMismatchException mismatch) {
        if ("id".equals(mismatch.getName())) {
            SessionRefusal.Problem kind = SessionRefusal.Problem.NOT_FOUND;
            return problem(HttpStatus.NOT_FOUND, kind.code(), kind.detail());
        }
        return problem(HttpStatus.BAD_REQUEST, "invalid-parameter", "Некоректний параметр запиту.");
    }

    private static ResponseEntity<ProblemDetail> problem(HttpStatus status, String code, String detail) {
        ProblemDetail problem = ProblemDetail.forStatusAndDetail(status, detail);
        problem.setType(URI.create(OwnAccountController.PROBLEM_BASE + code));
        problem.setProperty("code", code);
        return ResponseEntity.status(status).body(problem);
    }

    private static String currentSessionId(HttpServletRequest http) {
        HttpSession session = http.getSession(false);
        return session == null ? null : session.getId();
    }

    private static UUID accountId(Jwt jwt) {
        return UUID.fromString(jwt.getSubject());
    }

    /** @param revoked how many sessions ended @param accessTokenTtlSeconds how long their access tokens may still work */
    record RevokedOthers(int revoked, long accessTokenTtlSeconds) {
    }

    record SignIns(List<OwnSignInHistory.SignIn> items) {
    }
}
