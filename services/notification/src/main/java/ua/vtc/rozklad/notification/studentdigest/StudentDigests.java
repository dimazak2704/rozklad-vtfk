package ua.vtc.rozklad.notification.studentdigest;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZonedDateTime;
import java.util.Comparator;
import java.util.List;
import java.util.Objects;
import java.util.Optional;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;
import ua.vtc.rozklad.contracts.events.JournalEntriesChanged;
import ua.vtc.rozklad.notification.config.InfrastructureConfig;
import ua.vtc.rozklad.notification.core.CoreClient;
import ua.vtc.rozklad.notification.core.StudentNotifyDtos.DigestItem;
import ua.vtc.rozklad.notification.core.StudentNotifyDtos.StudentDigest;
import ua.vtc.rozklad.notification.core.UpstreamRejectedException;
import ua.vtc.rozklad.notification.core.UpstreamUnavailableException;
import ua.vtc.rozklad.notification.inbox.InboxWriter;
import ua.vtc.rozklad.notification.preference.Addressee;
import ua.vtc.rozklad.notification.preference.Channel;
import ua.vtc.rozklad.notification.preference.ChannelRouter;
import ua.vtc.rozklad.notification.preference.DigestMode;
import ua.vtc.rozklad.notification.preference.NotificationKind;
import ua.vtc.rozklad.notification.preference.Route;
import ua.vtc.rozklad.notification.preference.Route.Verdict;
import ua.vtc.rozklad.notification.preference.RoutedTelegram;
import ua.vtc.rozklad.notification.text.WebLinks;

/**
 * Student digests «Нові оцінки» (diploma S-07, lane 2-4a). A {@code journal.entries.changed} opens or stretches a
 * batch per student ({@link #onEntriesChanged}); when the batch is due the worker ({@link #sendDue}) asks core for
 * the student's values changed since the batch began and sends them once, as they are then: three edits of one cell
 * become one line with the last value, a grade deleted before the batch is due is not mentioned at all.
 *
 * <p>When: {@code debounce} after the last edit (IMMEDIATE, the default) or at {@code evening} (DAILY). Quiet hours
 * hold the whole digest (inbox and chat), so both show the same final state. Where: {@link ChannelRouter} for
 * {@link NotificationKind#STUDENT_GRADES_DIGEST}, a personal kind: the inbox and only the private chat bound to the
 * student's own account, never a group, admin or subscriber chat. Core is read outside any transaction; the row is
 * locked only while the messages are queued.
 */
@Service
public class StudentDigests {

    static final String INBOX_LINK = "/s/grades";

    private static final Logger log = LoggerFactory.getLogger(StudentDigests.class);
    private static final ZoneId ZONE = InfrastructureConfig.KYIV;
    private static final NotificationKind KIND = NotificationKind.STUDENT_GRADES_DIGEST;

    private final StudentDigestQueue queue;
    private final CoreClient core;
    private final ChannelRouter router;
    private final InboxWriter inbox;
    private final RoutedTelegram telegram;
    private final WebLinks links;
    private final StudentDigestProperties properties;
    private final TransactionTemplate transactions;
    private final Clock clock;

    StudentDigests(StudentDigestQueue queue, CoreClient core, ChannelRouter router, InboxWriter inbox,
                   RoutedTelegram telegram, WebLinks links, StudentDigestProperties properties,
                   TransactionTemplate transactions, Clock clock) {
        this.queue = queue;
        this.core = core;
        this.router = router;
        this.inbox = inbox;
        this.telegram = telegram;
        this.links = links;
        this.properties = properties;
        this.transactions = transactions;
        this.clock = clock;
    }

    /** Joins the event handler's transaction (the processed-event mark commits with the batches). */
    @Transactional(propagation = Propagation.MANDATORY)
    public void onEntriesChanged(JournalEntriesChanged event) {
        Instant now = clock.instant();
        // подія могла полежати в черзі: тиша рахується від пізнішого з моментів
        Instant edited = event.occurredAt();
        Instant dueAt = (edited.isAfter(now) ? edited : now).plus(properties.debounce());
        for (var studentId : event.studentIds().stream().filter(Objects::nonNull).distinct().toList()) {
            queue.changed(studentId, edited, dueAt, now);
        }
    }

    /** One round of the worker: every batch due now. @return how many digests were queued for delivery */
    public int sendDue() {
        int sent = 0;
        for (StudentDigestQueue.Batch batch : queue.due(clock.instant(), properties.batch())) {
            try {
                if (send(batch)) {
                    sent++;
                }
            } catch (RuntimeException e) {
                // один студент не зупиняє решту; рядок лишається й прийде знову
                log.error("Student digest of {} failed", batch.studentId(), e);
                transactions.executeWithoutResult(tx -> retry(batch));
            }
        }
        return sent;
    }

    private boolean send(StudentDigestQueue.Batch batch) {
        StudentDigest digest;
        try {
            // подію штампують після запису клітинок: сама правка трохи старша, тож питаємо з запасом,
            // а вже надіслане відсіює sent_until
            Optional<StudentDigest> found = core.studentDigest(batch.studentId(),
                    batch.since().minus(properties.lookback()));
            if (found.isEmpty()) {
                log.info("Student digest dropped: core knows no student {}", batch.studentId());
                transactions.executeWithoutResult(tx -> queue.drop(batch.studentId(), clock.instant()));
                return false;
            }
            digest = found.get();
        } catch (UpstreamUnavailableException | UpstreamRejectedException e) {
            log.warn("Student digest of {} postponed: {}", batch.studentId(), e.getMessage());
            transactions.executeWithoutResult(tx -> retry(batch));
            return false;
        }
        Instant now = clock.instant();
        List<DigestItem> items = digest.items().stream()
                .filter(item -> item.changedAt() != null)
                .filter(item -> batch.sentUntil() == null || item.changedAt().isAfter(batch.sentUntil()))
                .toList();
        Instant sentUntil = items.stream().map(DigestItem::changedAt).max(Comparator.naturalOrder())
                .filter(latest -> latest.isAfter(batch.lastChangeAt()))
                .orElse(batch.lastChangeAt());
        if (digest.accountId() == null || items.isEmpty()) {
            // немає кому або нічого (оцінку видалили до відправки): пакет закрито без повідомлення
            transactions.executeWithoutResult(tx -> queue.close(batch.studentId(), batch.lastChangeAt(), sentUntil,
                    now));
            return false;
        }
        Route route = router.decide(Addressee.student(digest.accountId(), batch.studentId()), KIND, now);
        Optional<Instant> later = later(route, batch, now);
        if (later.isPresent()) {
            transactions.executeWithoutResult(tx -> queue.postpone(batch.studentId(), batch.lastChangeAt(),
                    later.get(), now));
            return false;
        }
        Boolean queued = transactions.execute(tx -> deliver(batch, digest, items, route, sentUntil, now));
        return Boolean.TRUE.equals(queued);
    }

    /** The evening digest (DAILY) or the end of quiet hours, when the digest must wait. */
    private Optional<Instant> later(Route route, StudentDigestQueue.Batch batch, Instant now) {
        if (route.digestMode() == DigestMode.DAILY) {
            Instant evening = eveningAfter(batch.lastChangeAt());
            if (now.isBefore(evening)) {
                return Optional.of(evening);
            }
        }
        Route.Decision chat = route.channel(Channel.TELEGRAM);
        return chat.verdict() == Verdict.DEFER ? Optional.of(chat.notBefore()) : Optional.empty();
    }

    /** The first {@code evening} (Kyiv) at or after the last edit. */
    Instant eveningAfter(Instant lastChange) {
        ZonedDateTime local = lastChange.atZone(ZONE);
        ZonedDateTime evening = local.with(properties.evening()).withSecond(0).withNano(0);
        if (evening.isBefore(local)) {
            evening = evening.plusDays(1);
        }
        return evening.toInstant();
    }

    private boolean deliver(StudentDigestQueue.Batch batch, StudentDigest digest, List<DigestItem> items, Route route,
                            Instant sentUntil, Instant now) {
        Optional<StudentDigestQueue.Batch> locked = queue.lock(batch.studentId());
        if (locked.isEmpty() || !locked.get().pending()
                || !Objects.equals(locked.get().lastChangeAt(), batch.lastChangeAt())) {
            // нова правка прийшла, поки читали core: пакет подовжено, піде пізніше вже з нею
            return false;
        }
        String key = "student-digest:" + batch.studentId() + ":" + batch.since().toEpochMilli() + ":"
                + batch.lastChangeAt().toEpochMilli();
        boolean anything = false;
        if (route.channel(Channel.INAPP).verdict() == Verdict.SEND) {
            anything |= inbox.write(digest.accountId(), KIND.name(), StudentDigestTexts.title(digest.groupCode(), items),
                    StudentDigestTexts.plain(items), link(items), key + ":inbox");
        }
        String html = StudentDigestTexts.html(digest.groupCode(), items,
                links.line(withQuery(link(items), "from=tg"), "Відкрити мої оцінки"));
        anything |= !telegram.enqueue(route, html, key).isEmpty();
        queue.close(batch.studentId(), batch.lastChangeAt(), sentUntil, now);
        return anything;
    }

    /**
     * Where the digest opens: one discipline → its page, one cell → that entry highlighted ({@code ?column=}, the
     * student cabinet's grade page); several disciplines → the list of grades.
     */
    static String link(List<DigestItem> items) {
        List<java.util.UUID> gradebooks = items.stream().map(DigestItem::gradebookId).filter(Objects::nonNull)
                .distinct().toList();
        if (gradebooks.size() != 1 || items.stream().anyMatch(item -> item.gradebookId() == null)) {
            return INBOX_LINK;
        }
        String page = INBOX_LINK + "/" + gradebooks.getFirst();
        List<java.util.UUID> columns = items.stream().map(DigestItem::columnId).filter(Objects::nonNull).distinct()
                .toList();
        return columns.size() == 1 ? page + "?column=" + columns.getFirst() : page;
    }

    private static String withQuery(String link, String query) {
        return link + (link.contains("?") ? "&" : "?") + query;
    }

    private void retry(StudentDigestQueue.Batch batch) {
        Instant now = clock.instant();
        int attempts = batch.attempts() + 1;
        if (attempts >= properties.maxAttempts()) {
            log.warn("Student digest of {} given up after {} attempts", batch.studentId(), attempts);
            queue.drop(batch.studentId(), now);
            return;
        }
        queue.retry(batch.studentId(), now.plus(properties.backoff(attempts)), now);
    }
}
