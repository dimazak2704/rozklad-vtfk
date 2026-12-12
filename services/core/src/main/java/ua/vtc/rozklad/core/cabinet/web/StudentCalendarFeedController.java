package ua.vtc.rozklad.core.cabinet.web;

import java.nio.charset.StandardCharsets;
import java.time.Duration;
import org.springframework.http.CacheControl;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RestController;
import ua.vtc.rozklad.core.cabinet.internal.ics.StudentIcsService;

/**
 * {@code GET /api/public/ics/{token}.ics} (permitAll, ROADMAP §5.3 row 2): the student's personal calendar feed for
 * Google, Apple or Outlook calendars, which cannot send a Bearer token. The token in the path is the only secret; an
 * unknown, rotated or revoked token is 404 (never 401/403, so a guess learns nothing). Timetable only. The answer is
 * private, not indexed and never sent as a referrer.
 */
@RestController
class StudentCalendarFeedController {

    static final MediaType TEXT_CALENDAR = new MediaType("text", "calendar", StandardCharsets.UTF_8);

    private final StudentIcsService feeds;

    StudentCalendarFeedController(StudentIcsService feeds) {
        this.feeds = feeds;
    }

    @GetMapping("/api/public/ics/{token}.ics")
    ResponseEntity<byte[]> feed(@PathVariable String token) {
        String calendar = feeds.feed(token);
        return ResponseEntity.ok()
                .contentType(TEXT_CALENDAR)
                .cacheControl(CacheControl.maxAge(Duration.ofMinutes(15)).cachePrivate())
                .header("X-Robots-Tag", "noindex, nofollow")
                .header("Referrer-Policy", "no-referrer")
                .header(HttpHeaders.CONTENT_DISPOSITION,
                        ContentDisposition.inline().filename("rozklad-my.ics").build().toString())
                .body(calendar.getBytes(StandardCharsets.UTF_8));
    }
}
