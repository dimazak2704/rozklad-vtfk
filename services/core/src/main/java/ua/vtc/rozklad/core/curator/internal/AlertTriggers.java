package ua.vtc.rozklad.core.curator.internal;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.modulith.events.ApplicationModuleListener;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import ua.vtc.rozklad.core.journal.JournalEntriesChanged;

/**
 * When the curator's alerts are evaluated: after the commit of every journal change that touched students (in its
 * own transaction; a failure leaves the event publication incomplete, so it is resubmitted, and the evaluation is
 * idempotent) and every night for all groups (a changed rule set, a new excuse, the turn of a month).
 */
@Component
class AlertTriggers {

    private static final Logger log = LoggerFactory.getLogger(AlertTriggers.class);

    private final AlertEvaluator evaluator;

    AlertTriggers(AlertEvaluator evaluator) {
        this.evaluator = evaluator;
    }

    @ApplicationModuleListener
    void on(JournalEntriesChanged event) {
        if (event.studentIds().isEmpty()) {
            return;
        }
        AlertEvaluator.Result result = evaluator.evaluateGroup(event.groupId(), event.studentIds());
        if (result.raised() > 0 || result.withdrawn() > 0) {
            log.info("Curator alerts of group {}: {} raised, {} withdrawn", event.groupId(), result.raised(),
                    result.withdrawn());
        }
    }

    @Scheduled(cron = "${app.curator.alerts-cron:0 20 2 * * *}", zone = "Europe/Kyiv")
    void nightly() {
        try {
            evaluator.evaluateAll();
        } catch (RuntimeException e) {
            log.error("Nightly curator alert evaluation failed; it runs again next night", e);
        }
    }
}
