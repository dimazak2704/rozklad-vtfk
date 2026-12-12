package ua.vtc.rozklad.auth.google.classroom;

import jakarta.servlet.http.HttpServletRequest;
import java.net.URI;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/**
 * {@code GET /auth/google/classroom/callback}: where Google sends the browser after the Classroom consent. The
 * consent must be the one this browser's session started ({@link PendingConsent}); the answer is always a redirect
 * back to the SPA with {@code ?classroom=<outcome>}, never a page with details.
 */
@RestController
class ClassroomConsentCallbackController {

    private final ClassroomGrants grants;

    ClassroomConsentCallbackController(ClassroomGrants grants) {
        this.grants = grants;
    }

    @GetMapping(ClassroomGrants.CALLBACK_PATH)
    ResponseEntity<Void> callback(@RequestParam(required = false) String state,
            @RequestParam(required = false) String code, @RequestParam(required = false) String error,
            HttpServletRequest request) {
        String target = PendingConsent.take(request.getSession(false), state)
                .map(pending -> grants.complete(pending, code, error))
                .orElseGet(grants::expired);
        return ResponseEntity.status(HttpStatus.FOUND)
                .header(HttpHeaders.LOCATION, URI.create(target).toString())
                .header(HttpHeaders.CACHE_CONTROL, "no-store")
                .build();
    }
}
