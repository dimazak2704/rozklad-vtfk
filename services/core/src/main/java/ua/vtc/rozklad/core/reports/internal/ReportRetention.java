package ua.vtc.rozklad.core.reports.internal;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/**
 * Housekeeping of document jobs: removes documents older than {@code app.reports.retention} (7 days, DEC-42) and
 * fails jobs left waiting or running by a previous process ({@code app.reports.stale-after}).
 */
@Component
class ReportRetention {

    private static final Logger log = LoggerFactory.getLogger(ReportRetention.class);

    private final DocumentStore store;
    private final DocumentJobService jobs;

    ReportRetention(DocumentStore store, DocumentJobService jobs) {
        this.store = store;
        this.jobs = jobs;
    }

    @Scheduled(cron = "0 35 * * * *", zone = "Europe/Kyiv")
    public void purgeExpired() {
        int removed = store.deleteExpired();
        if (removed > 0) {
            log.info("Removed {} expired report jobs", removed);
        }
    }

    @Scheduled(fixedDelayString = "${app.reports.watchdog-interval:PT5M}",
            initialDelayString = "${app.reports.watchdog-interval:PT5M}")
    public void failStale() {
        jobs.failStale();
    }
}
