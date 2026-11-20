package ua.vtc.rozklad.core.journal.internal;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.modulith.events.ApplicationModuleListener;
import org.springframework.stereotype.Component;
import ua.vtc.rozklad.contracts.events.ScheduleChanged;

/**
 * Keeps the journal's LESSON columns in step with the lessons: every {@code schedule.changed} (a published version,
 * a published order, a calendar edit, an edit of dated lessons) syncs the named groups over the event's dates, past
 * dates included, because orders can be back-dated. Runs after the publisher's commit in its own transaction; a
 * failure leaves the event publication incomplete, so it is resubmitted (the sync is idempotent).
 */
@Component
class ScheduleChangedListener {

    private static final Logger log = LoggerFactory.getLogger(ScheduleChangedListener.class);

    private final GradebookService gradebooks;

    ScheduleChangedListener(GradebookService gradebooks) {
        this.gradebooks = gradebooks;
    }

    @ApplicationModuleListener
    void on(ScheduleChanged event) {
        SyncSummary summary = gradebooks.scheduleChanged(event.dates(), event.groupIds());
        if (summary.groups() > 0) {
            log.info("Journal columns synced after {} ({}): {}", event.reason(), event.eventId(), summary);
        }
    }
}
