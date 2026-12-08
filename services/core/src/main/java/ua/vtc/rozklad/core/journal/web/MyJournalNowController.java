package ua.vtc.rozklad.core.journal.web;

import java.util.UUID;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import ua.vtc.rozklad.core.journal.internal.now.NowDtos.JournalNowDto;
import ua.vtc.rozklad.core.journal.internal.now.NowDtos.JournalTodayDto;
import ua.vtc.rozklad.core.journal.internal.now.NowService;

/**
 * {@code /api/me/journal/now} and {@code /api/me/journal/today}: the phone roll call (ROADMAP 1-2a, J-05). Roles
 * TEACHER and ADMIN (matcher 6); only the pairs the caller teaches are listed. The answers carry student names, so
 * they are never stored by a shared cache.
 */
@RestController
@RequestMapping("/api/me/journal")
class MyJournalNowController {

    private final NowService now;

    MyJournalNowController(NowService now) {
        this.now = now;
    }

    @GetMapping("/now")
    ResponseEntity<JournalNowDto> now(@RequestParam(required = false) UUID columnId) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(now.now(columnId));
    }

    @GetMapping("/today")
    ResponseEntity<JournalTodayDto> today() {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(now.today());
    }
}
