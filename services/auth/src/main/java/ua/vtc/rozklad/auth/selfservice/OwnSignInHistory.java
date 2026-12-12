package ua.vtc.rozklad.auth.selfservice;

import java.sql.Timestamp;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/**
 * Recent sign-ins of one's own account from {@code login_attempt}: password and Google sign-ins with their outcome
 * and network, within {@link #WINDOW}. Only attempts the service tied to this account are there (a wrong password
 * for a known login, a refused Google account bound to it); guesses of unknown logins never are. The journal holds
 * no raw logins, user agents or passwords, so neither does this list.
 */
@Repository
class OwnSignInHistory {

    static final Duration WINDOW = Duration.ofDays(30);
    static final int DEFAULT_LIMIT = 20;
    static final int MAX_LIMIT = 50;

    private final JdbcClient jdbc;
    private final Clock clock;

    OwnSignInHistory(JdbcClient jdbc, Clock clock) {
        this.jdbc = jdbc;
        this.clock = clock;
    }

    List<SignIn> recent(UUID accountId, Integer limit) {
        int size = limit == null ? DEFAULT_LIMIT : Math.clamp(limit, 1, MAX_LIMIT);
        return jdbc.sql("""
                SELECT occurred_at, method, outcome, host(ip_prefix) || '/' || masklen(ip_prefix) AS network
                  FROM login_attempt
                 WHERE account_id = ? AND method IN ('PASSWORD', 'GOOGLE') AND occurred_at >= ?
                 ORDER BY occurred_at DESC, id DESC
                 LIMIT ?
                """)
                .param(accountId)
                .param(Timestamp.from(clock.instant().minus(WINDOW)))
                .param(size)
                .query((rs, row) -> new SignIn(rs.getTimestamp("occurred_at").toInstant(), rs.getString("method"),
                        rs.getString("outcome"), rs.getString("network")))
                .list();
    }

    /**
     * @param method  {@code PASSWORD} or {@code GOOGLE}
     * @param outcome {@code SUCCESS} or the refusal ({@code BAD_CREDENTIALS}, {@code LOCKED}, …)
     * @param network the network of the attempt ({@code /24}, {@code /64}), or {@code null}
     */
    record SignIn(Instant at, String method, String outcome, String network) {
    }
}
