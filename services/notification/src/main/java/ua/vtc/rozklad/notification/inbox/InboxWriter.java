package ua.vtc.rozklad.notification.inbox;

import java.time.Clock;
import java.time.temporal.ChronoUnit;
import java.util.Objects;
import java.util.UUID;
import java.util.regex.Pattern;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;
import ua.vtc.rozklad.notification.shared.Ids;

/**
 * The one way to put a notification into an account's in-app inbox (channel INAPP). Callers decide first
 * whether the account wants it ({@code ChannelRouter}); the writer only stores it, once per
 * {@code (accountId, dedupKey)}, so a redelivered event writes nothing new. It joins the caller's transaction:
 * the item and the caller's own state (for example the processed event id) commit together, and
 * {@code inbox.changed} goes out only after that commit.
 * <p>
 * Text is shown as plain text in the web app. Too long a title or body is cut with «…» rather than losing the
 * notification; a wrong kind, link or dedup key is a programming error ({@link IllegalArgumentException}).
 */
@Component
public class InboxWriter {

    public static final int MAX_TITLE = 200;
    public static final int MAX_BODY = 2000;
    public static final int MAX_LINK = 500;
    public static final int MAX_DEDUP_KEY = 200;

    private static final Pattern KIND = Pattern.compile("[A-Z][A-Z0-9_]{0,39}");
    /** A path inside the app: one leading slash, no scheme, no {@code //host}, no backslash or whitespace. */
    private static final Pattern LINK = Pattern.compile("/(?![/\\\\])[^\\s\\\\]*");
    private static final String ELLIPSIS = "…";

    private final InboxStore store;
    private final InboxChangedPublisher publisher;
    private final Clock clock;

    InboxWriter(InboxStore store, InboxChangedPublisher publisher, Clock clock) {
        this.store = store;
        this.publisher = publisher;
        this.clock = clock;
    }

    /**
     * Stores one item for the account.
     *
     * @param kind     name of the {@code NotificationKind} ({@code STUDENT_GRADES_DIGEST})
     * @param title    required, plain text
     * @param body     optional, plain text
     * @param link     optional path inside the web app ({@code /s/grades?from=inbox})
     * @param dedupKey idempotency key of the source, unique per account ({@code <eventId>:inbox})
     * @return {@code true} when stored, {@code false} when the account already has an item with this key
     */
    @Transactional
    public boolean write(UUID accountId, String kind, String title, String body, String link, String dedupKey) {
        Objects.requireNonNull(accountId, "accountId");
        if (kind == null || !KIND.matcher(kind).matches()) {
            throw new IllegalArgumentException("Inbox kind must be a NotificationKind name: " + kind);
        }
        String cleanTitle = cut(title == null ? "" : title.strip(), MAX_TITLE);
        if (cleanTitle.isEmpty()) {
            throw new IllegalArgumentException("Inbox title is required");
        }
        String cleanBody = body == null || body.isBlank() ? null : cut(body.strip(), MAX_BODY);
        String cleanLink = link == null || link.isBlank() ? null : link.strip();
        if (cleanLink != null && (cleanLink.length() > MAX_LINK || !LINK.matcher(cleanLink).matches())) {
            throw new IllegalArgumentException("Inbox link must be a path inside the app: " + cleanLink);
        }
        if (dedupKey == null || dedupKey.isBlank() || dedupKey.length() > MAX_DEDUP_KEY) {
            throw new IllegalArgumentException("Inbox dedup key must have 1.." + MAX_DEDUP_KEY + " characters");
        }
        // мікросекунди: так зберігає PostgreSQL, тож курсор сторінки точно збігається з рядком
        boolean written = store.insertIfAbsent(Ids.newId(), accountId, kind, cleanTitle, cleanBody, cleanLink,
                dedupKey, clock.instant().truncatedTo(ChronoUnit.MICROS)) == 1;
        if (written) {
            publisher.changed(accountId);
        }
        return written;
    }

    private static String cut(String text, int max) {
        if (text.length() <= max) {
            return text;
        }
        int end = max - ELLIPSIS.length();
        if (Character.isHighSurrogate(text.charAt(end - 1))) {
            end--;
        }
        return text.substring(0, end).stripTrailing() + ELLIPSIS;
    }
}
