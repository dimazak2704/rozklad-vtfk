package ua.vtc.rozklad.notification.studentdigest;

import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.stream.Stream;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;
import ua.vtc.rozklad.contracts.OrderRowType;
import ua.vtc.rozklad.contracts.events.OrderPayload;
import ua.vtc.rozklad.contracts.events.OrderPayload.Item;
import ua.vtc.rozklad.contracts.events.OrderPublished;
import ua.vtc.rozklad.notification.config.InfrastructureConfig;
import ua.vtc.rozklad.notification.core.CoreClient;
import ua.vtc.rozklad.notification.core.StudentNotifyDtos.SubstitutionStudents;
import ua.vtc.rozklad.notification.core.UpstreamRejectedException;
import ua.vtc.rozklad.notification.core.UpstreamUnavailableException;
import ua.vtc.rozklad.notification.inbox.InboxWriter;
import ua.vtc.rozklad.notification.orders.OrderTexts;
import ua.vtc.rozklad.notification.preference.Addressee;
import ua.vtc.rozklad.notification.preference.Channel;
import ua.vtc.rozklad.notification.preference.ChannelRouter;
import ua.vtc.rozklad.notification.preference.NotificationKind;
import ua.vtc.rozklad.notification.preference.Route;
import ua.vtc.rozklad.notification.preference.Route.Verdict;
import ua.vtc.rozklad.notification.preference.RoutedTelegram;
import ua.vtc.rozklad.notification.shared.Ids;
import ua.vtc.rozklad.notification.text.Html;
import ua.vtc.rozklad.notification.text.UaDates;
import ua.vtc.rozklad.notification.text.WebLinks;

/**
 * Tells students about a substitution in their own schedule (diploma S-07, lane 2-4a). When an order is published
 * ({@code order.published}), every row tied to a change of today or later is stored with its wording (the same as
 * in the group chat), in the event handler's transaction. The worker ({@link #pushDue}) then asks core which
 * students the change reaches on its date (the whole group or only the affected subgroup) and sends
 * {@link NotificationKind#STUDENT_SUBSTITUTION} to each: the inbox and only the private chat bound to the student's
 * own account. Core is read outside any transaction; a failed read is retried with a growing pause.
 */
@Service
public class StudentSubstitutions {

    static final String INBOX_LINK = "/s/today";
    static final String TELEGRAM_LINK = "/s/today?from=tg";

    private static final Logger log = LoggerFactory.getLogger(StudentSubstitutions.class);
    private static final NotificationKind KIND = NotificationKind.STUDENT_SUBSTITUTION;

    private final StudentSubstitutionStore store;
    private final CoreClient core;
    private final ChannelRouter router;
    private final InboxWriter inbox;
    private final RoutedTelegram telegram;
    private final WebLinks links;
    private final StudentDigestProperties properties;
    private final TransactionTemplate transactions;
    private final Clock clock;

    StudentSubstitutions(StudentSubstitutionStore store, CoreClient core, ChannelRouter router, InboxWriter inbox,
                         RoutedTelegram telegram, WebLinks links, StudentDigestProperties properties,
                         TransactionTemplate transactions, Clock clock) {
        this.store = store;
        this.core = core;
        this.router = router;
        this.inbox = inbox;
        this.telegram = telegram;
        this.links = links;
        this.properties = properties;
        this.transactions = transactions;
        this.clock = clock;
    }

    /** Stores the order's changes for the worker; joins the event handler's transaction. */
    @Transactional(propagation = Propagation.MANDATORY)
    public int onOrderPublished(OrderPublished event) {
        OrderPayload order = event.order();
        LocalDate today = LocalDate.now(clock.withZone(InfrastructureConfig.KYIV));
        if (order.date().isBefore(today)) {
            // минулий день: студентам уже нічого не змінить
            return 0;
        }
        Map<UUID, List<Item>> byChange = new LinkedHashMap<>();
        Stream.concat(order.items().stream(), order.roomChanges().stream())
                .filter(item -> item.changeId() != null && item.rowType() != OrderRowType.AS_SCHEDULED)
                .forEach(item -> byChange.computeIfAbsent(item.changeId(), key -> new ArrayList<>()).add(item));
        Instant now = clock.instant();
        int stored = 0;
        for (var entry : byChange.entrySet()) {
            List<Item> rows = entry.getValue();
            String groupCode = rows.getFirst().groupCode();
            stored += store.insertIfAbsent(Ids.newId(), order.id(), entry.getKey(), order.date(), groupCode,
                    title(groupCode, order.date()), html(groupCode, order.date(), rows), now);
        }
        return stored;
    }

    static String title(String groupCode, LocalDate date) {
        String group = groupCode == null || groupCode.isBlank() ? "" : " · " + groupCode.strip();
        return "Заміна" + group + " · " + UaDates.weekdayDayMonth(date);
    }

    static String html(String groupCode, LocalDate date, List<Item> rows) {
        StringBuilder text = new StringBuilder("🔁 ").append(Html.b(Html.escape(title(groupCode, date))));
        for (Item row : rows) {
            text.append("\n\n").append(OrderTexts.describe(row, false));
        }
        return text.toString();
    }

    /** One round of the worker. @return how many students were told */
    public int pushDue() {
        int told = 0;
        for (StudentSubstitutionStore.Push push : store.due(clock.instant(), properties.batch())) {
            try {
                told += push(push);
            } catch (RuntimeException e) {
                log.error("Student substitution push {} failed", push.id(), e);
                transactions.executeWithoutResult(tx -> retry(push));
            }
        }
        return told;
    }

    private int push(StudentSubstitutionStore.Push push) {
        SubstitutionStudents reached;
        try {
            Optional<SubstitutionStudents> found = core.substitutionStudents(push.changeId());
            if (found.isEmpty()) {
                log.info("Student substitution push {} skipped: core knows no change {}", push.id(), push.changeId());
                transactions.executeWithoutResult(tx -> store.finish(push.id(), "SKIPPED", 0, clock.instant()));
                return 0;
            }
            reached = found.get();
        } catch (UpstreamUnavailableException | UpstreamRejectedException e) {
            log.warn("Student substitution push {} postponed: {}", push.id(), e.getMessage());
            transactions.executeWithoutResult(tx -> retry(push));
            return 0;
        }
        Instant now = clock.instant();
        List<Route> routes = reached.students().stream()
                .filter(student -> student.accountId() != null && student.studentId() != null)
                .distinct()
                .map(student -> router.decide(Addressee.student(student.accountId(), student.studentId()), KIND, now))
                .filter(Route::delivers)
                .toList();
        Integer told = transactions.execute(tx -> deliver(push, routes, now));
        return told == null ? 0 : told;
    }

    private int deliver(StudentSubstitutionStore.Push push, List<Route> routes, Instant now) {
        if (store.lockPending(push.id()).isEmpty()) {
            return 0;
        }
        String key = "student-substitution:" + push.id();
        String html = push.html() + links.line(TELEGRAM_LINK, "Відкрити мій розклад");
        String plain = Html.toPlain(push.html().substring(push.html().indexOf("\n\n") + 2)).strip();
        int told = 0;
        for (Route route : routes) {
            boolean anything = false;
            if (route.channel(Channel.INAPP).verdict() == Verdict.SEND) {
                anything |= inbox.write(route.to().accountId(), KIND.name(), push.title(), plain, INBOX_LINK,
                        key + ":inbox");
            }
            anything |= !telegram.enqueue(route, html, key + ":" + route.to().accountId()).isEmpty();
            if (anything) {
                told++;
            }
        }
        store.finish(push.id(), "DONE", told, now);
        return told;
    }

    private void retry(StudentSubstitutionStore.Push push) {
        Instant now = clock.instant();
        int attempts = push.attempts() + 1;
        if (attempts >= properties.maxAttempts()) {
            log.warn("Student substitution push {} given up after {} attempts", push.id(), attempts);
            store.finish(push.id(), "FAILED", null, now);
            return;
        }
        store.retry(push.id(), now.plus(properties.backoff(attempts)));
    }

    /** Housekeeping: finished pushes are kept 30 days for diagnostics. */
    @Transactional
    public int purgeFinished() {
        return store.deleteFinishedBefore(clock.instant().minus(java.time.Duration.ofDays(30)));
    }
}
