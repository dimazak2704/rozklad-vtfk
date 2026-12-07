package ua.vtc.rozklad.core.shared.sse;

import jakarta.servlet.http.HttpServletResponse;
import java.util.UUID;
import org.springframework.http.MediaType;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;
import ua.vtc.rozklad.core.shared.security.CurrentUser;

/**
 * {@code GET /api/events/stream}: realtime events for ADMIN and TEACHER sessions. The stream ends when the access
 * token expires; a reload of the tab ({@code X-Tab-Id}) replaces its previous stream; 429 / 503 with
 * {@code Retry-After} when too many streams are open ({@link SseBroadcaster}).
 */
@RestController
@RequestMapping("/api/events")
class EventStreamController {

    /** Id of the browser tab (its session storage): a reload replaces the tab's previous stream. */
    static final String TAB_ID_HEADER = "X-Tab-Id";
    private static final int UUID_LENGTH = 36;

    private final SseBroadcaster broadcaster;

    EventStreamController(SseBroadcaster broadcaster) {
        this.broadcaster = broadcaster;
    }

    @GetMapping(path = "/stream", produces = MediaType.TEXT_EVENT_STREAM_VALUE)
    SseEmitter stream(CurrentUser user, @AuthenticationPrincipal Jwt token,
            @RequestHeader(name = TAB_ID_HEADER, required = false) String tabId, HttpServletResponse response) {
        SseEmitter emitter = broadcaster.subscribe(user, token == null ? null : token.getExpiresAt(), tabId(tabId));
        response.setHeader("Cache-Control", "no-cache");
        // nginx не буферизує потік, інакше події приходять пачками
        response.setHeader("X-Accel-Buffering", "no");
        return emitter;
    }

    /** A UUID, otherwise {@code null}: a malformed id only loses the replacement on reload. */
    static UUID tabId(String header) {
        if (header == null || header.length() != UUID_LENGTH) {
            return null;
        }
        try {
            return UUID.fromString(header);
        } catch (IllegalArgumentException malformed) {
            return null;
        }
    }
}
