package ua.vtc.rozklad.notification.inbox;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/**
 * SQL of {@code inbox_item}. Every call is one statement on an index of the table (V102): pages on
 * {@code (account_id, created_at DESC, id DESC)}, counts and «read all» on the partial unread index.
 */
@Repository
class InboxStore {

    private static final String COLUMNS = "id, account_id, kind, title, body, link, created_at, read_at";

    private final JdbcClient jdbc;

    InboxStore(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    /** @return 1 when inserted, 0 when the account already has an item with this dedup key */
    int insertIfAbsent(UUID id, UUID accountId, String kind, String title, String body, String link,
                       String dedupKey, Instant createdAt) {
        return jdbc.sql("""
                        INSERT INTO inbox_item (id, account_id, kind, title, body, link, dedup_key, created_at)
                        VALUES (:id, :accountId, :kind, :title, :body, :link, :dedupKey, :createdAt)
                        ON CONFLICT (account_id, dedup_key) DO NOTHING
                        """)
                .param("id", id)
                .param("accountId", accountId)
                .param("kind", kind)
                .param("title", title)
                .param("body", body)
                .param("link", link)
                .param("dedupKey", dedupKey)
                .param("createdAt", Timestamp.from(createdAt))
                .update();
    }

    /** Newest first; with a cursor only the items strictly older than it. */
    List<InboxItem> page(UUID accountId, InboxCursor after, int limit) {
        if (after == null) {
            return jdbc.sql("SELECT " + COLUMNS + " FROM inbox_item WHERE account_id = :accountId "
                            + "ORDER BY created_at DESC, id DESC LIMIT :limit")
                    .param("accountId", accountId)
                    .param("limit", limit)
                    .query(InboxStore::item)
                    .list();
        }
        return jdbc.sql("SELECT " + COLUMNS + " FROM inbox_item WHERE account_id = :accountId "
                        + "AND (created_at, id) < (:createdAt, :id) ORDER BY created_at DESC, id DESC LIMIT :limit")
                .param("accountId", accountId)
                .param("createdAt", Timestamp.from(after.createdAt()))
                .param("id", after.id())
                .param("limit", limit)
                .query(InboxStore::item)
                .list();
    }

    long unread(UUID accountId) {
        return jdbc.sql("SELECT count(*) FROM inbox_item WHERE account_id = :accountId AND read_at IS NULL")
                .param("accountId", accountId)
                .query(Long.class)
                .single();
    }

    /** @return 1 when the item of this account was unread and is read now */
    int markRead(UUID accountId, UUID id, Instant now) {
        return jdbc.sql("UPDATE inbox_item SET read_at = :now "
                        + "WHERE id = :id AND account_id = :accountId AND read_at IS NULL")
                .param("now", Timestamp.from(now))
                .param("id", id)
                .param("accountId", accountId)
                .update();
    }

    boolean exists(UUID accountId, UUID id) {
        return jdbc.sql("SELECT EXISTS (SELECT 1 FROM inbox_item WHERE id = :id AND account_id = :accountId)")
                .param("id", id)
                .param("accountId", accountId)
                .query(Boolean.class)
                .single();
    }

    /** Marks every unread item of the account created no later than {@code upTo}; returns how many. */
    int markAllRead(UUID accountId, Instant upTo, Instant now) {
        return jdbc.sql("UPDATE inbox_item SET read_at = :now "
                        + "WHERE account_id = :accountId AND read_at IS NULL AND created_at <= :upTo")
                .param("now", Timestamp.from(now))
                .param("accountId", accountId)
                .param("upTo", Timestamp.from(upTo))
                .update();
    }

    int deleteCreatedBefore(Instant before) {
        return jdbc.sql("DELETE FROM inbox_item WHERE created_at < :before")
                .param("before", Timestamp.from(before))
                .update();
    }

    private static InboxItem item(ResultSet rs, int row) throws SQLException {
        Timestamp readAt = rs.getTimestamp("read_at");
        return new InboxItem(rs.getObject("id", UUID.class), rs.getObject("account_id", UUID.class),
                rs.getString("kind"), rs.getString("title"), rs.getString("body"), rs.getString("link"),
                rs.getTimestamp("created_at").toInstant(), readAt == null ? null : readAt.toInstant());
    }
}
