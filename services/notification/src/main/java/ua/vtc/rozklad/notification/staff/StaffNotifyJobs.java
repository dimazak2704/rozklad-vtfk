package ua.vtc.rozklad.notification.staff;

import java.time.Clock;
import java.time.LocalDate;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import ua.vtc.rozklad.notification.config.InfrastructureConfig;

/**
 * Schedule of the staff notifications (lane 3-3a): roll-call reminders and threshold alerts every
 * {@code app.staff-notify.poll-interval}, the morning count with the morning digest, the curators' summary at
 * {@code app.staff-notify.curator-daily-cron}, old dedupe rows at night. A failing round is logged and runs again
 * on the next tick; everything is off with {@code app.staff-notify.enabled=false}.
 */
@Component
public class StaffNotifyJobs {

    private static final Logger log = LoggerFactory.getLogger(StaffNotifyJobs.class);

    private final JournalReminders reminders;
    private final CuratorSummaries curators;
    private final StaffNotifyProperties properties;
    private final Clock clock;

    StaffNotifyJobs(JournalReminders reminders, CuratorSummaries curators, StaffNotifyProperties properties,
                    Clock clock) {
        this.reminders = reminders;
        this.curators = curators;
        this.properties = properties;
        this.clock = clock;
    }

    @Scheduled(fixedDelayString = "${app.staff-notify.poll-interval:5m}", initialDelayString = "PT45S")
    public void tick() {
        if (properties.enabled()) {
            runSafely("journal reminders", reminders::remindDue);
            runSafely("curator alerts", curators::sendAlerts);
        }
    }

    @Scheduled(cron = "${app.bot.digest-cron:0 30 7 * * MON-FRI}", zone = "Europe/Kyiv")
    public void morning() {
        if (properties.enabled()) {
            runSafely("morning journal count", () -> reminders.morningCount(today()));
        }
    }

    @Scheduled(cron = "${app.staff-notify.curator-daily-cron:0 30 16 * * MON-FRI}", zone = "Europe/Kyiv")
    public void curatorDaily() {
        if (properties.enabled()) {
            runSafely("curator summaries", () -> curators.sendDaily(today()));
        }
    }

    @Scheduled(cron = "0 50 3 * * *", zone = "Europe/Kyiv")
    public void nightly() {
        runSafely("journal reminder cleanup", reminders::purgeOld);
    }

    private LocalDate today() {
        return LocalDate.now(clock.withZone(InfrastructureConfig.KYIV));
    }

    private static void runSafely(String job, Runnable task) {
        try {
            task.run();
        } catch (RuntimeException e) {
            log.error("Scheduled job «{}» failed; it runs again on the next tick", job, e);
        }
    }
}
