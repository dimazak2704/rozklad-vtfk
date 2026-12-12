package ua.vtc.rozklad.auth.google.classroom;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.Optional;
import java.util.UUID;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/** Rows of {@code google_classroom_grant} (V1_204): one grant per account. */
@Repository
class ClassroomGrantStore {

    private static final String SELECT = """
            SELECT account_id, google_subject, google_email, hosted_domain, scopes, key_id, refresh_token, broken_at,
                   created_at, updated_at, version
              FROM google_classroom_grant
            """;

    private final JdbcClient jdbc;

    ClassroomGrantStore(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    Optional<StoredGrant> find(UUID accountId) {
        return jdbc.sql(SELECT + " WHERE account_id = ?").param(accountId).query(ClassroomGrantStore::map).optional();
    }

    /** The row, locked until the end of the transaction. */
    Optional<StoredGrant> lock(UUID accountId) {
        return jdbc.sql(SELECT + " WHERE account_id = ? FOR UPDATE").param(accountId).query(ClassroomGrantStore::map)
                .optional();
    }

    /** Inserts the grant or replaces the one the account had (a reconnect); the version grows on every replace. */
    void upsert(UUID accountId, GoogleIdentity identity, String scopes, GrantCipher.Sealed token, Instant now) {
        jdbc.sql("""
                INSERT INTO google_classroom_grant (account_id, google_subject, google_email, hosted_domain, scopes,
                        key_id, refresh_token, broken_at, created_at, updated_at, version)
                VALUES (:account, :subject, :email, :domain, :scopes, :key, :token, NULL, :now, :now, 0)
                ON CONFLICT (account_id) DO UPDATE SET google_subject = EXCLUDED.google_subject,
                        google_email = EXCLUDED.google_email, hosted_domain = EXCLUDED.hosted_domain,
                        scopes = EXCLUDED.scopes, key_id = EXCLUDED.key_id, refresh_token = EXCLUDED.refresh_token,
                        broken_at = NULL, created_at = EXCLUDED.created_at, updated_at = EXCLUDED.updated_at,
                        version = google_classroom_grant.version + 1
                """)
                .param("account", accountId)
                .param("subject", identity.subject())
                .param("email", identity.email())
                .param("domain", identity.hostedDomain())
                .param("scopes", scopes)
                .param("key", token.keyId())
                .param("token", token.value())
                .param("now", Timestamp.from(now))
                .update();
    }

    /** Google refused the refresh token ({@code invalid_grant}): the teacher has to connect again. */
    void markBroken(UUID accountId, long version, Instant now) {
        jdbc.sql("""
                UPDATE google_classroom_grant SET broken_at = ?, updated_at = ?, version = version + 1
                 WHERE account_id = ? AND version = ? AND broken_at IS NULL
                """).params(Timestamp.from(now), Timestamp.from(now), accountId, version).update();
    }

    boolean delete(UUID accountId) {
        return jdbc.sql("DELETE FROM google_classroom_grant WHERE account_id = ?").param(accountId).update() > 0;
    }

    /** The Google side of a grant: who consented and on which Workspace domain. */
    record GoogleIdentity(String subject, String email, String hostedDomain) {
    }

    /** A stored grant; {@code refreshToken} is sealed, never the token itself. */
    record StoredGrant(UUID accountId, GoogleIdentity identity, String scopes, String keyId, byte[] refreshToken,
            Instant brokenAt, Instant createdAt, Instant updatedAt, long version) {

        boolean broken() {
            return brokenAt != null;
        }
    }

    private static StoredGrant map(ResultSet rs, int row) throws SQLException {
        return new StoredGrant(
                rs.getObject("account_id", UUID.class),
                new GoogleIdentity(rs.getString("google_subject"), rs.getString("google_email"),
                        rs.getString("hosted_domain")),
                rs.getString("scopes"),
                rs.getString("key_id"),
                rs.getBytes("refresh_token"),
                instant(rs.getTimestamp("broken_at")),
                instant(rs.getTimestamp("created_at")),
                instant(rs.getTimestamp("updated_at")),
                rs.getLong("version"));
    }

    private static Instant instant(Timestamp value) {
        return value == null ? null : value.toInstant();
    }
}
