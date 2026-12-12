package ua.vtc.rozklad.auth.claim;

import java.sql.Timestamp;
import java.time.Instant;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;
import ua.vtc.rozklad.auth.login.ClientAddress;

/**
 * Limits guessing on {@code POST /auth/claim/start}, like {@code LoginThrottleFilter} does for passwords: failed
 * codes ({@code login_attempt} with method {@code CLAIM}, outcome {@code CLAIM_INVALID}) are counted per network and
 * over all networks. A refused attempt never looks the code up. Without a client address only the global limit
 * applies.
 */
@Component
public class ClaimThrottle {

    private final JdbcClient jdbc;
    private final ClaimProperties properties;

    public ClaimThrottle(JdbcClient jdbc, ClaimProperties properties) {
        this.jdbc = jdbc;
        this.properties = properties;
    }

    /** Whether this attempt may look a code up. */
    public boolean allows(ClientAddress address, Instant now) {
        if (address.prefix() != null && jdbc.sql("""
                SELECT count(*) FROM login_attempt
                 WHERE method = 'CLAIM' AND outcome = 'CLAIM_INVALID' AND ip_prefix = ?::cidr AND occurred_at > ?
                """).params(address.prefix(), Timestamp.from(now.minus(properties.networkWindow())))
                .query(Long.class).single() >= properties.networkFailures()) {
            return false;
        }
        return jdbc.sql("""
                SELECT count(*) FROM login_attempt
                 WHERE method = 'CLAIM' AND outcome = 'CLAIM_INVALID' AND occurred_at > ?
                """).param(Timestamp.from(now.minusSeconds(60))).query(Long.class).single()
                < properties.globalFailures();
    }
}
