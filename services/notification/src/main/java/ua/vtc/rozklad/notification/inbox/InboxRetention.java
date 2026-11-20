package ua.vtc.rozklad.notification.inbox;

import java.time.Clock;
import java.time.Duration;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

/**
 * Deletes inbox items older than {@link #RETENTION} every night, read or not. Items are stamped with the domain
 * clock (the stand time on the demo stand), so their age is measured on the same clock.
 */
@Component
public class InboxRetention {

    public static final Duration RETENTION = Duration.ofDays(90);

    private static final Logger log = LoggerFactory.getLogger(InboxRetention.class);

    private final InboxStore store;
    private final Clock clock;

    InboxRetention(InboxStore store, Clock clock) {
        this.store = store;
        this.clock = clock;
    }

    /** @return how many items were deleted */
    @Scheduled(cron = "0 50 3 * * *", zone = "Europe/Kyiv")
    @Transactional
    public int purge() {
        int removed = store.deleteCreatedBefore(clock.instant().minus(RETENTION));
        if (removed > 0) {
            log.info("Inbox retention: removed {} items older than {} days", removed, RETENTION.toDays());
        }
        return removed;
    }
}
