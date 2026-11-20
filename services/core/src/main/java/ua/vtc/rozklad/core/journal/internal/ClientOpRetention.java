package ua.vtc.rozklad.core.journal.internal;

import java.time.Clock;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;
import ua.vtc.rozklad.core.journal.JournalClientOpRepository;

/**
 * Forgets applied client ops after {@code app.journal.client-op-retention} (30 days, design §3): the offline queue
 * drops its own ops after 7 days (§11.8), so an older repeat cannot come.
 */
@Component
class ClientOpRetention {

    private static final Logger log = LoggerFactory.getLogger(ClientOpRetention.class);

    private final JournalClientOpRepository clientOps;
    private final JournalProperties properties;
    private final Clock clock;

    ClientOpRetention(JournalClientOpRepository clientOps, JournalProperties properties, Clock clock) {
        this.clientOps = clientOps;
        this.properties = properties;
        this.clock = clock;
    }

    @Scheduled(cron = "0 25 3 * * *", zone = "Europe/Kyiv")
    @Transactional
    public void purgeOld() {
        int removed = clientOps.deleteAppliedBefore(clock.instant().minus(properties.clientOpRetention()));
        if (removed > 0) {
            log.info("Removed {} journal client ops older than {}", removed, properties.clientOpRetention());
        }
    }
}
