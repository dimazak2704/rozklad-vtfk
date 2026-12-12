package ua.vtc.rozklad.notification.staff;

import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;
import ua.vtc.rozklad.notification.config.InfrastructureConfig;
import ua.vtc.rozklad.notification.core.CoreClient;
import ua.vtc.rozklad.notification.core.CoreDtos.PublicMeta;
import ua.vtc.rozklad.notification.core.CoreQueries;
import ua.vtc.rozklad.notification.core.StaffNotifyDtos.CuratorAlert;
import ua.vtc.rozklad.notification.core.StaffNotifyDtos.CuratorDigests;
import ua.vtc.rozklad.notification.core.StaffNotifyDtos.GroupDigest;
import ua.vtc.rozklad.notification.core.UpstreamRejectedException;
import ua.vtc.rozklad.notification.core.UpstreamUnavailableException;
import ua.vtc.rozklad.notification.inbox.InboxWriter;
import ua.vtc.rozklad.notification.preference.Addressee;
import ua.vtc.rozklad.notification.preference.Channel;
import ua.vtc.rozklad.notification.preference.ChannelRouter;
import ua.vtc.rozklad.notification.preference.DigestMode;
import ua.vtc.rozklad.notification.preference.NotificationKind;
import ua.vtc.rozklad.notification.preference.Route;
import ua.vtc.rozklad.notification.preference.RoutedTelegram;
import ua.vtc.rozklad.notification.text.WebLinks;

/**
 * C-07: the curator's day. At 16:30 of a study day each curator whose group had absences, grades or open threshold
 * alerts gets the day's summary (inbox and private chat, kind {@code CURATOR_DAILY}); empty days and non-study days
 * send nothing. Between summaries a new threshold alert ({@code CURATOR_THRESHOLD}) is told as soon as it settled,
 * unless the curator chose the daily mode for it: then it waits for the summary. Told alerts are acknowledged in core
 * (idempotent), also when the curator's preferences let nothing through, so they are not offered again.
 *
 * <p>Student names go to the curator's own inbox and private chat only ({@link PrivateRoutes}).
 */
@Service
public class CuratorSummaries {

    static final NotificationKind DAILY = NotificationKind.CURATOR_DAILY;
    static final NotificationKind THRESHOLD = NotificationKind.CURATOR_THRESHOLD;

    private static final Logger log = LoggerFactory.getLogger(CuratorSummaries.class);

    private final CoreClient core;
    private final CoreQueries queries;
    private final ChannelRouter router;
    private final InboxWriter inbox;
    private final RoutedTelegram telegram;
    private final WebLinks links;
    private final StaffNotifyProperties properties;
    private final TransactionTemplate transaction;
    private final Clock clock;

    CuratorSummaries(CoreClient core, CoreQueries queries, ChannelRouter router, InboxWriter inbox,
                     RoutedTelegram telegram, WebLinks links, StaffNotifyProperties properties,
                     TransactionTemplate transaction, Clock clock) {
        this.core = core;
        this.queries = queries;
        this.router = router;
        this.inbox = inbox;
        this.telegram = telegram;
        this.links = links;
        this.properties = properties;
        this.transaction = transaction;
        this.clock = clock;
    }

    /** @return summaries that reached a curator through at least one channel */
    public int sendDaily(LocalDate date) {
        Instant now = clock.instant();
        CuratorDigests digests;
        try {
            PublicMeta meta = queries.meta();
            if (!meta.studyDay() || !date.equals(meta.today())) {
                log.info("Curator summaries skipped: {} is not a study day", date);
                return 0;
            }
            digests = core.curatorDigests(date, false);
        } catch (UpstreamUnavailableException | UpstreamRejectedException e) {
            log.warn("Curator summaries skipped: core unavailable ({})", e.getMessage());
            return 0;
        }
        int sent = 0;
        List<java.util.UUID> told = new ArrayList<>();
        for (GroupDigest group : digests.groups()) {
            if (group.emptyDay() || !reachable(group)) {
                continue;
            }
            if (Boolean.TRUE.equals(transaction.execute(status -> daily(date, group, now)))) {
                sent++;
            }
            group.alerts().forEach(alert -> told.add(alert.id()));
        }
        acknowledge(told);
        log.info("Curator summaries {}: {} sent, {} alert(s) included", date, sent, told.size());
        return sent;
    }

    private boolean daily(LocalDate date, GroupDigest group, Instant now) {
        Route route = PrivateRoutes.privateNow(router.decide(curator(group), DAILY, now));
        String dedupKey = "curator-daily:" + date + ":" + group.group().id();
        String path = "/me/curator/" + group.group().id() + "/attendance";
        boolean delivered = false;
        if (PrivateRoutes.sends(route, Channel.INAPP)) {
            delivered |= inbox.write(group.curator().accountId(), DAILY.name(), StaffTexts.dailyTitle(group),
                    StaffTexts.dailyBody(date, group), path, dedupKey);
        }
        if (PrivateRoutes.sends(route, Channel.TELEGRAM)) {
            delivered |= !telegram.enqueue(route, StaffTexts.dailyHtml(date, group), dedupKey,
                    JournalReminders.button(links, "Відкрити відвідуваність", path).orElse(null)).isEmpty();
        }
        return delivered;
    }

    /** @return alerts told now (curators in the daily mode wait for the summary) */
    public int sendAlerts() {
        Instant now = clock.instant();
        LocalDate today = LocalDate.now(clock.withZone(InfrastructureConfig.KYIV));
        CuratorDigests digests;
        try {
            digests = core.curatorDigests(today, true);
        } catch (UpstreamUnavailableException | UpstreamRejectedException e) {
            log.warn("Curator alerts skipped: core unavailable ({})", e.getMessage());
            return 0;
        }
        Instant settled = now.minus(properties.alertSettle());
        int told = 0;
        List<java.util.UUID> handled = new ArrayList<>();
        for (GroupDigest group : digests.groups()) {
            if (!reachable(group)) {
                continue;
            }
            for (CuratorAlert alert : group.alerts()) {
                if (alert.id() == null || alert.raisedAt() == null || alert.raisedAt().isAfter(settled)) {
                    continue;
                }
                Route route = PrivateRoutes.privateNow(router.decide(curator(group), THRESHOLD, now));
                if (route.digestMode() == DigestMode.DAILY) {
                    continue;
                }
                if (Boolean.TRUE.equals(transaction.execute(status -> alert(group, alert, route)))) {
                    told++;
                }
                handled.add(alert.id());
            }
        }
        acknowledge(handled);
        if (!handled.isEmpty()) {
            log.info("Curator alerts: {} told, {} acknowledged", told, handled.size());
        }
        return told;
    }

    private boolean alert(GroupDigest group, CuratorAlert alert, Route route) {
        String dedupKey = "curator-alert:" + alert.id();
        String path = alert.student() != null && alert.student().id() != null
                ? "/me/curator/" + group.group().id() + "/students/" + alert.student().id()
                : "/me/curator/" + group.group().id() + "/attendance";
        boolean delivered = false;
        if (PrivateRoutes.sends(route, Channel.INAPP)) {
            delivered |= inbox.write(group.curator().accountId(), THRESHOLD.name(),
                    StaffTexts.alertTitle(group.group().code(), alert), StaffTexts.alertBody(alert), path, dedupKey);
        }
        if (PrivateRoutes.sends(route, Channel.TELEGRAM)) {
            delivered |= !telegram.enqueue(route, StaffTexts.alertHtml(group.group().code(), alert), dedupKey,
                    JournalReminders.button(links, "Відкрити картку студента", path).orElse(null)).isEmpty();
        }
        return delivered;
    }

    /** Failure leaves the alerts open: the next round offers them again and the dedupe keys stop repeats. */
    private void acknowledge(List<java.util.UUID> ids) {
        for (int from = 0; from < ids.size(); from += 500) {
            List<java.util.UUID> batch = ids.subList(from, Math.min(ids.size(), from + 500));
            try {
                core.ackCuratorAlerts(batch);
            } catch (UpstreamUnavailableException | UpstreamRejectedException e) {
                log.warn("Curator alerts not acknowledged ({}): they are offered again", e.getMessage());
                return;
            }
        }
    }

    private static Addressee curator(GroupDigest group) {
        return Addressee.teacher(group.curator().accountId(), group.curator().teacherId());
    }

    private static boolean reachable(GroupDigest group) {
        return group.group() != null && group.group().id() != null && group.curator() != null
                && group.curator().accountId() != null && group.curator().teacherId() != null;
    }
}
