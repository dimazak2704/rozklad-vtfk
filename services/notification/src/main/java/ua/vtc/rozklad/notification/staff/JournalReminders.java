package ua.vtc.rozklad.notification.staff;

import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.stream.Collectors;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;
import ua.vtc.rozklad.notification.config.InfrastructureConfig;
import ua.vtc.rozklad.notification.core.CoreClient;
import ua.vtc.rozklad.notification.core.CoreDtos.PublicMeta;
import ua.vtc.rozklad.notification.core.CoreQueries;
import ua.vtc.rozklad.notification.core.StaffNotifyDtos.PendingPair;
import ua.vtc.rozklad.notification.core.UpstreamRejectedException;
import ua.vtc.rozklad.notification.core.UpstreamUnavailableException;
import ua.vtc.rozklad.notification.inbox.InboxWriter;
import ua.vtc.rozklad.notification.preference.Addressee;
import ua.vtc.rozklad.notification.preference.Channel;
import ua.vtc.rozklad.notification.preference.ChannelRouter;
import ua.vtc.rozklad.notification.preference.NotificationKind;
import ua.vtc.rozklad.notification.preference.Route;
import ua.vtc.rozklad.notification.preference.RoutedTelegram;
import ua.vtc.rozklad.notification.telegram.ReplyMarkup.InlineButton;
import ua.vtc.rozklad.notification.telegram.ReplyMarkup.InlineKeyboard;
import ua.vtc.rozklad.notification.text.WebLinks;

/**
 * J-11: a teacher whose pair ended without a roll call gets one reminder per pair, in the cabinet inbox (a link to the
 * roll call of that pair) and in his private Telegram chat, as his preferences and quiet hours allow. The columns of
 * one pair (subgroups, a joint stream) make one reminder. In the morning of a study day each teacher with unmarked
 * pairs of the last week gets their count, «Чекають заповнення: N пар».
 *
 * <p>Core is read outside any transaction; each reminder claims its columns ({@code journal_reminder}) and writes the
 * inbox item and the Telegram messages in one transaction, so a restart or a second instance never repeats it.
 */
@Service
public class JournalReminders {

    static final NotificationKind KIND = NotificationKind.JOURNAL_REMINDER;
    static final String OPEN_BUTTON = "Відкрити перекличку";

    private static final Logger log = LoggerFactory.getLogger(JournalReminders.class);

    private final CoreClient core;
    private final CoreQueries queries;
    private final JournalReminderStore store;
    private final ChannelRouter router;
    private final InboxWriter inbox;
    private final RoutedTelegram telegram;
    private final WebLinks links;
    private final StaffNotifyProperties properties;
    private final TransactionTemplate transaction;
    private final Clock clock;

    JournalReminders(CoreClient core, CoreQueries queries, JournalReminderStore store, ChannelRouter router,
                     InboxWriter inbox, RoutedTelegram telegram, WebLinks links, StaffNotifyProperties properties,
                     TransactionTemplate transaction, Clock clock) {
        this.core = core;
        this.queries = queries;
        this.store = store;
        this.router = router;
        this.inbox = inbox;
        this.telegram = telegram;
        this.links = links;
        this.properties = properties;
        this.transaction = transaction;
        this.clock = clock;
    }

    private record PairKey(UUID accountId, UUID teacherId, LocalDate date, int pair) {
    }

    /** @return reminders that reached the teacher through at least one channel */
    public int remindDue() {
        Instant now = clock.instant();
        List<PendingPair> pending;
        try {
            pending = core.journalPending(now.minus(properties.lookback())).pairs();
        } catch (UpstreamUnavailableException | UpstreamRejectedException e) {
            log.warn("Journal reminders skipped: core unavailable ({})", e.getMessage());
            return 0;
        }
        Instant due = now.minus(properties.grace());
        Map<PairKey, List<PendingPair>> byPair = pending.stream()
                .filter(pair -> reachable(pair) && pair.endsAt() != null && !pair.endsAt().isAfter(due))
                .sorted(Comparator.comparing(PendingPair::endsAt))
                .collect(Collectors.groupingBy(pair -> new PairKey(pair.teacher().accountId(), pair.teacher().id(),
                        pair.date(), pair.pair()), LinkedHashMap::new, Collectors.toList()));
        int reminded = 0;
        for (Map.Entry<PairKey, List<PendingPair>> pair : byPair.entrySet()) {
            if (Boolean.TRUE.equals(transaction.execute(status -> remind(pair.getKey(), pair.getValue(), now)))) {
                reminded++;
            }
        }
        if (reminded > 0) {
            log.info("Journal reminders: {} sent for {} pending pair(s)", reminded, byPair.size());
        }
        return reminded;
    }

    private boolean remind(PairKey key, List<PendingPair> columns, Instant now) {
        List<PendingPair> claimed = columns.stream().filter(column -> store.claim(column, now)).toList();
        if (claimed.isEmpty()) {
            return false;
        }
        Route route = PrivateRoutes.privateNow(router.decide(Addressee.teacher(key.accountId(), key.teacherId()),
                KIND, now));
        String path = rollCallPath(claimed.getFirst());
        String dedupKey = "journal-reminder:" + claimed.getFirst().columnId();
        boolean delivered = false;
        if (PrivateRoutes.sends(route, Channel.INAPP)) {
            delivered |= inbox.write(key.accountId(), KIND.name(), StaffTexts.reminderTitle(claimed),
                    StaffTexts.reminderBody(claimed), path, dedupKey);
        }
        if (PrivateRoutes.sends(route, Channel.TELEGRAM)) {
            delivered |= !telegram.enqueue(route, StaffTexts.reminderHtml(claimed), dedupKey,
                    button(path).orElse(null)).isEmpty();
        }
        return delivered;
    }

    /** The roll call of the column (the web's {@code /me/journal/now} reads {@code columnId}). */
    static String rollCallPath(PendingPair column) {
        return "/me/journal/now?columnId=" + column.columnId();
    }

    /**
     * Morning count of unmarked pairs per teacher on a study day.
     *
     * @return teachers told
     */
    public int morningCount(LocalDate date) {
        Instant now = clock.instant();
        List<PendingPair> pending;
        try {
            PublicMeta meta = queries.meta();
            if (!meta.studyDay() || !date.equals(meta.today())) {
                log.info("Morning journal count skipped: {} is not a study day", date);
                return 0;
            }
            pending = core.journalPending(now.minus(properties.morningLookback())).pairs();
        } catch (UpstreamUnavailableException | UpstreamRejectedException e) {
            log.warn("Morning journal count skipped: core unavailable ({})", e.getMessage());
            return 0;
        }
        Map<PairKey, List<PendingPair>> byTeacher = pending.stream()
                .filter(this::reachable)
                .filter(pair -> pair.date().isBefore(date))
                .collect(Collectors.groupingBy(pair -> new PairKey(pair.teacher().accountId(), pair.teacher().id(),
                        null, 0), LinkedHashMap::new, Collectors.toList()));
        int told = 0;
        for (Map.Entry<PairKey, List<PendingPair>> teacher : byTeacher.entrySet()) {
            List<PendingPair> pairs = teacher.getValue();
            int count = (int) pairs.stream().map(pair -> pair.date() + "#" + pair.pair()).distinct().count();
            LocalDate oldest = pairs.stream().map(PendingPair::date).min(Comparator.naturalOrder()).orElse(date);
            if (Boolean.TRUE.equals(transaction.execute(status -> tellCount(teacher.getKey(), date, count, oldest,
                    now)))) {
                told++;
            }
        }
        log.info("Morning journal count {}: {} teacher(s) told", date, told);
        return told;
    }

    private boolean tellCount(PairKey teacher, LocalDate date, int count, LocalDate oldest, Instant now) {
        Route route = PrivateRoutes.privateNow(router.decide(Addressee.teacher(teacher.accountId(),
                teacher.teacherId()), KIND, now));
        String dedupKey = "journal-morning:" + date + ":" + teacher.accountId();
        boolean delivered = false;
        if (PrivateRoutes.sends(route, Channel.INAPP)) {
            delivered |= inbox.write(teacher.accountId(), KIND.name(), StaffTexts.pendingCountTitle(count),
                    StaffTexts.pendingCountBody(count, oldest), "/me/journal", dedupKey);
        }
        if (PrivateRoutes.sends(route, Channel.TELEGRAM)) {
            delivered |= !telegram.enqueue(route, StaffTexts.pendingCountHtml(count, oldest), dedupKey,
                    button("/me/journal").orElse(null)).isEmpty();
        }
        return delivered;
    }

    /** Removes dedupe rows of pairs older than the retention. */
    public int purgeOld() {
        return store.purgeBefore(LocalDate.now(clock.withZone(InfrastructureConfig.KYIV))
                .minusDays(properties.retention().toDays()));
    }

    private boolean reachable(PendingPair pair) {
        return pair.teacher() != null && pair.teacher().id() != null && pair.teacher().accountId() != null
                && pair.date() != null && pair.group() != null && pair.discipline() != null;
    }

    static Optional<InlineKeyboard> button(WebLinks links, String text, String path) {
        return links.absolute(path).map(url -> InlineKeyboard.rows(List.of(InlineButton.link(text, url))));
    }

    private Optional<InlineKeyboard> button(String path) {
        return button(links, OPEN_BUTTON, path);
    }
}
