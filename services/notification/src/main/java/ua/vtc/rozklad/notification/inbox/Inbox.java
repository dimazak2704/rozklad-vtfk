package ua.vtc.rozklad.notification.inbox;

import java.time.Clock;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.UUID;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import ua.vtc.rozklad.notification.web.NotFoundException;

/**
 * The caller's own inbox: pages newest first, the unread count, marking read. Every method takes the account
 * from the token, so nobody reaches another account's items: a foreign or unknown id is the same 404. Marking
 * read is monotonic and idempotent (unread → read, never back), so it needs no version.
 */
@Service
public class Inbox {

    public static final int DEFAULT_LIMIT = 20;
    public static final int MAX_LIMIT = 50;
    static final String NOT_FOUND = "Сповіщення не знайдено. Можливо, його вже видалено.";

    private final InboxStore store;
    private final InboxChangedPublisher publisher;
    private final Clock clock;

    Inbox(InboxStore store, InboxChangedPublisher publisher, Clock clock) {
        this.store = store;
        this.publisher = publisher;
        this.clock = clock;
    }

    /**
     * @param cursor {@code nextCursor} of the previous page or {@code null} for the newest items
     * @param limit  1..{@value #MAX_LIMIT}
     */
    @Transactional(readOnly = true)
    public Page page(UUID accountId, String cursor, int limit) {
        if (limit < 1 || limit > MAX_LIMIT) {
            throw new IllegalArgumentException("limit must be 1.." + MAX_LIMIT);
        }
        List<InboxItem> rows = store.page(accountId, InboxCursor.decode(cursor), limit + 1);
        if (rows.size() <= limit) {
            return new Page(rows, null);
        }
        List<InboxItem> items = rows.subList(0, limit);
        return new Page(List.copyOf(items), InboxCursor.of(items.getLast()).encode());
    }

    @Transactional(readOnly = true)
    public long unread(UUID accountId) {
        return store.unread(accountId);
    }

    /** @return the unread count after the change */
    @Transactional
    public long markRead(UUID accountId, UUID itemId) {
        if (store.markRead(accountId, itemId, now()) == 1) {
            publisher.changed(accountId);
        } else if (!store.exists(accountId, itemId)) {
            throw new NotFoundException(NOT_FOUND);
        }
        return store.unread(accountId);
    }

    /**
     * Marks read every item stored before the call: the update sees only committed rows, so an item that arrives
     * during the call stays unread. No time bound: items carry the domain clock, which on the demo stand moves
     * back on every {@code up --time}, and an item «from the future» must not stay unread.
     *
     * @return the unread count after the change
     */
    @Transactional
    public long markAllRead(UUID accountId) {
        if (store.markAllRead(accountId, now()) > 0) {
            publisher.changed(accountId);
        }
        return store.unread(accountId);
    }

    private Instant now() {
        return clock.instant().truncatedTo(ChronoUnit.MICROS);
    }

    /** A page newest first; {@code nextCursor} is {@code null} on the last page. */
    public record Page(List<InboxItem> items, String nextCursor) {

        public Page {
            items = List.copyOf(items);
        }
    }
}
