package ua.vtc.rozklad.notification.inbox;

import java.time.Instant;
import java.util.UUID;

/**
 * One in-app notification of one account, as stored. {@code readAt} is {@code null} while unread.
 *
 * @param kind name of a {@code NotificationKind}
 * @param body may be {@code null}
 * @param link a path inside the web app ({@code /s/grades}) or {@code null}
 */
public record InboxItem(UUID id, UUID accountId, String kind, String title, String body, String link,
                        Instant createdAt, Instant readAt) {

    public boolean read() {
        return readAt != null;
    }
}
