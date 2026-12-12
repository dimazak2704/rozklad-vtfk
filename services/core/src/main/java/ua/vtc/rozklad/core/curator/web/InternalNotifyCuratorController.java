package ua.vtc.rozklad.core.curator.web;

import java.time.Clock;
import java.time.LocalDate;
import java.util.List;
import java.util.Objects;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import ua.vtc.rozklad.core.curator.internal.CuratorDigestService;
import ua.vtc.rozklad.core.curator.internal.CuratorNotifyDtos.AckRequest;
import ua.vtc.rozklad.core.curator.internal.CuratorNotifyDtos.AckResult;
import ua.vtc.rozklad.core.curator.internal.CuratorNotifyDtos.CuratorDigestsDto;
import ua.vtc.rozklad.core.shared.error.FieldValidationException;

/**
 * The curator's internals for notification (SERVICE_NOTIFICATION, ROADMAP §5.3 row 12, lane 3-3a; fixtures in
 * {@code testdata/contracts/notify/}): the daily summaries with the undelivered threshold alerts, and the
 * acknowledgement of delivered alerts (idempotent).
 */
@RestController
class InternalNotifyCuratorController {

    static final int MAX_ACK = 500;

    private final CuratorDigestService digests;
    private final Clock clock;

    InternalNotifyCuratorController(CuratorDigestService digests, Clock clock) {
        this.digests = digests;
        this.clock = clock;
    }

    /**
     * {@code GET /api/internal/notify/curator/digests?date=&alertsOnly=}: {@code date} (ISO) from
     * {@value CuratorDigestService#MAX_DAYS_BACK} days back to today.
     */
    @GetMapping("/api/internal/notify/curator/digests")
    CuratorDigestsDto digests(@RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate date,
                              @RequestParam(defaultValue = "false") boolean alertsOnly) {
        LocalDate today = LocalDate.now(clock);
        if (date.isAfter(today) || date.isBefore(today.minusDays(CuratorDigestService.MAX_DAYS_BACK))) {
            throw FieldValidationException.of("date", "Дата — від " + CuratorDigestService.MAX_DAYS_BACK
                    + " днів тому до сьогодні");
        }
        return digests.digests(date, alertsOnly);
    }

    /** {@code POST /api/internal/notify/curator/alerts/ack} with {@code {"ids": […]}} (1..{@value #MAX_ACK}). */
    @PostMapping("/api/internal/notify/curator/alerts/ack")
    AckResult ack(@RequestBody AckRequest request) {
        List<java.util.UUID> ids = request == null || request.ids() == null ? List.of() : request.ids();
        if (ids.isEmpty() || ids.size() > MAX_ACK || ids.stream().anyMatch(Objects::isNull)) {
            throw FieldValidationException.of("ids", "Від 1 до " + MAX_ACK + " ідентифікаторів");
        }
        return new AckResult(digests.ack(ids));
    }
}
