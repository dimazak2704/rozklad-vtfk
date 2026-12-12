package ua.vtc.rozklad.auth.claim;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.Optional;
import java.util.UUID;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/** The {@code claim_ticket} table. */
@Repository
public class ClaimTickets {

    private static final String SELECT = """
            SELECT id, account_id, display_name, student_hint, group_code, email_domain, expires_at, revoked_at, used_at
              FROM claim_ticket
            """;

    private final JdbcClient jdbc;

    public ClaimTickets(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    public Optional<ClaimTicket> findById(UUID id) {
        return jdbc.sql(SELECT + " WHERE id = ?").param(id).query(ClaimTickets::map).optional();
    }

    /** The ticket with its row locked until the end of the transaction (one redemption at a time). */
    public Optional<ClaimTicket> lockById(UUID id) {
        return jdbc.sql(SELECT + " WHERE id = ? FOR UPDATE").param(id).query(ClaimTickets::map).optional();
    }

    public Optional<ClaimTicket> findByHash(byte[] codeHash) {
        return jdbc.sql(SELECT + " WHERE code_hash = ?").param(codeHash).query(ClaimTickets::map).optional();
    }

    /** Whether a ticket with this id stores exactly this hash (an idempotent repeat of a registration). */
    public boolean sameHash(UUID id, byte[] codeHash) {
        return jdbc.sql("SELECT count(*) FROM claim_ticket WHERE id = ? AND code_hash = ?").params(id, codeHash)
                .query(Long.class).single() > 0;
    }

    public boolean hashTaken(byte[] codeHash) {
        return jdbc.sql("SELECT count(*) FROM claim_ticket WHERE code_hash = ?").param(codeHash)
                .query(Long.class).single() > 0;
    }

    /** Revokes every open ticket of the account; returns how many. */
    public int revokeOpenOf(UUID accountId, Instant now) {
        return jdbc.sql("""
                UPDATE claim_ticket SET revoked_at = ?
                 WHERE account_id = ? AND revoked_at IS NULL AND used_at IS NULL
                """).params(Timestamp.from(now), accountId).update();
    }

    public void insert(NewTicket ticket, Instant now, String actor) {
        jdbc.sql("""
                INSERT INTO claim_ticket (id, code_hash, account_id, display_name, student_hint, group_code, email_domain,
                                          expires_at, created_at, created_by)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """)
                .params(ticket.id(), ticket.codeHash(), ticket.accountId(), ticket.displayName(), ticket.studentHint(),
                        ticket.groupCode(), ticket.emailDomain(), Timestamp.from(ticket.expiresAt()),
                        Timestamp.from(now), actor)
                .update();
    }

    /** Revokes the ticket unless it is already used or revoked; {@code false} when nothing changed. */
    public boolean revoke(UUID id, Instant now) {
        return jdbc.sql("UPDATE claim_ticket SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL AND used_at IS NULL")
                .params(Timestamp.from(now), id).update() > 0;
    }

    public void markUsed(UUID id, Instant now) {
        jdbc.sql("UPDATE claim_ticket SET used_at = ? WHERE id = ? AND used_at IS NULL")
                .params(Timestamp.from(now), id).update();
    }

    private static ClaimTicket map(ResultSet rs, int row) throws SQLException {
        return new ClaimTicket(rs.getObject("id", UUID.class), rs.getObject("account_id", UUID.class),
                rs.getString("display_name"), rs.getString("student_hint"), rs.getString("group_code"),
                rs.getString("email_domain"), instant(rs, "expires_at"), instant(rs, "revoked_at"),
                instant(rs, "used_at"));
    }

    private static Instant instant(ResultSet rs, String column) throws SQLException {
        Timestamp value = rs.getTimestamp(column);
        return value == null ? null : value.toInstant();
    }

    /** A ticket to register; {@code codeHash} is 32 bytes. */
    public record NewTicket(UUID id, byte[] codeHash, UUID accountId, String displayName, String studentHint,
            String groupCode, String emailDomain, Instant expiresAt) {
    }
}
