package ua.vtc.rozklad.core.journal.web;

import java.time.Instant;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import ua.vtc.rozklad.core.journal.internal.notify.PendingDtos.PendingPairsDto;
import ua.vtc.rozklad.core.journal.internal.notify.PendingPairsService;

/**
 * {@code GET /api/internal/notify/journal/pending?since=} (SERVICE_NOTIFICATION, ROADMAP §5.3 row 12, lane 3-3a):
 * the pairs that ended since {@code since} (ISO instant, at most {@value PendingPairsService#MAX_DAYS_BACK} days back)
 * and still have no roll call, for the teachers' reminders and the morning summary. No student data.
 */
@RestController
class InternalJournalPendingController {

    private final PendingPairsService pending;

    InternalJournalPendingController(PendingPairsService pending) {
        this.pending = pending;
    }

    @GetMapping("/api/internal/notify/journal/pending")
    PendingPairsDto pending(@RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE_TIME) Instant since) {
        return pending.pending(since);
    }
}
