package ua.vtc.rozklad.core.assist.web;

import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;
import ua.vtc.rozklad.core.assist.internal.AssistDtos.CapabilitiesDto;
import ua.vtc.rozklad.core.assist.internal.AssistOverview;

/**
 * {@code GET /api/capabilities} (TEACHER, ADMIN, STUDENT): which optional features the UI may offer. Today the AI
 * mode per purpose ({@code LIVE | DEMO | OFF}, ROADMAP §5.7); the web shows «Демо-ШІ» for {@code DEMO} and hides AI
 * buttons for {@code OFF}.
 */
@RestController
class CapabilitiesController {

    private final AssistOverview overview;

    CapabilitiesController(AssistOverview overview) {
        this.overview = overview;
    }

    @GetMapping("/api/capabilities")
    ResponseEntity<CapabilitiesDto> capabilities() {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(overview.capabilities());
    }
}
