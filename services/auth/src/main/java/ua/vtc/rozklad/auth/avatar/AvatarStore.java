package ua.vtc.rozklad.auth.avatar;

import java.sql.Timestamp;
import java.time.Instant;
import java.util.Optional;
import java.util.UUID;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/** {@code account_avatar}: one row per account, every change of the photo or its visibility bumps {@code version}. */
@Repository
class AvatarStore {

    private final JdbcClient jdbc;

    AvatarStore(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    /** The state without the image bytes; empty when the account never had an avatar row. */
    Optional<State> state(UUID accountId) {
        return jdbc.sql("""
                SELECT image IS NOT NULL AS has_image, source_hash, hidden, version, updated_at
                  FROM account_avatar WHERE account_id = ?
                """)
                .param(accountId)
                .query((rs, row) -> new State(rs.getBoolean("has_image"), rs.getBytes("source_hash"),
                        rs.getBoolean("hidden"), rs.getLong("version"), rs.getTimestamp("updated_at").toInstant()))
                .optional();
    }

    /** The image of exactly this version, if it exists and is not hidden. */
    Optional<byte[]> visibleImage(UUID accountId, long version) {
        return jdbc.sql("""
                SELECT image FROM account_avatar
                 WHERE account_id = ? AND version = ? AND NOT hidden AND image IS NOT NULL
                """)
                .param(accountId)
                .param(version)
                .query((rs, row) -> rs.getBytes("image"))
                .optional();
    }

    /** Stores a new photo from {@code sourceHash}; the account must exist (FK). */
    void storeImage(UUID accountId, byte[] jpeg, byte[] sourceHash, Instant now) {
        jdbc.sql("""
                INSERT INTO account_avatar (account_id, image, source_hash, hidden, version, fetched_at, updated_at)
                VALUES (:id, :image, :source, false, 1, :now, :now)
                ON CONFLICT (account_id) DO UPDATE
                   SET image = EXCLUDED.image, source_hash = EXCLUDED.source_hash, fetched_at = EXCLUDED.fetched_at,
                       version = account_avatar.version + 1, updated_at = EXCLUDED.updated_at
                """)
                .param("id", accountId)
                .param("image", jpeg)
                .param("source", sourceHash)
                .param("now", Timestamp.from(now))
                .update();
    }

    /**
     * Forgets the photo and remembers {@code sourceHash} (when not {@code null}) as handled, so the same picture is
     * not fetched again. The version changes only if there was a photo.
     */
    void clearImage(UUID accountId, byte[] sourceHash, Instant now) {
        jdbc.sql("""
                INSERT INTO account_avatar (account_id, source_hash, hidden, version, updated_at)
                VALUES (:id, :source, false, 0, :now)
                ON CONFLICT (account_id) DO UPDATE
                   SET source_hash = coalesce(EXCLUDED.source_hash, account_avatar.source_hash),
                       version = account_avatar.version
                                 + CASE WHEN account_avatar.image IS NULL THEN 0 ELSE 1 END,
                       updated_at = CASE WHEN account_avatar.image IS NULL THEN account_avatar.updated_at
                                         ELSE EXCLUDED.updated_at END,
                       image = NULL
                """)
                .param("id", accountId)
                .param("source", sourceHash)
                .param("now", Timestamp.from(now))
                .update();
    }

    /**
     * Sets the visibility if the row still has {@code expectedVersion} (a missing row counts as version 0).
     *
     * @return {@code false} when the version is stale
     */
    boolean setHidden(UUID accountId, boolean hidden, long expectedVersion, Instant now) {
        jdbc.sql("""
                INSERT INTO account_avatar (account_id, hidden, version, updated_at) VALUES (?, false, 0, ?)
                ON CONFLICT (account_id) DO NOTHING
                """)
                .param(accountId)
                .param(Timestamp.from(now))
                .update();
        return jdbc.sql("""
                UPDATE account_avatar SET hidden = ?, version = version + 1, updated_at = ?
                 WHERE account_id = ? AND version = ?
                """)
                .param(hidden)
                .param(Timestamp.from(now))
                .param(accountId)
                .param(expectedVersion)
                .update() == 1;
    }

    /**
     * @param hasImage   a photo is stored
     * @param sourceHash SHA-256 of the picture URL last handled, or {@code null}
     */
    record State(boolean hasImage, byte[] sourceHash, boolean hidden, long version, Instant updatedAt) {
    }
}
