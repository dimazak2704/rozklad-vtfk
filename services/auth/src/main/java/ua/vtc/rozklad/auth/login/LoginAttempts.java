package ua.vtc.rozklad.auth.login;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.sql.Timestamp;
import java.time.Duration;
import java.time.Instant;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;
import ua.vtc.rozklad.auth.account.SignInIdentifier;
import ua.vtc.rozklad.auth.config.AuthServerProperties;

/**
 * The {@code login_attempt} journal: input of the lockout rules and the audit of sign-in decisions.
 * Identifiers are stored as SHA-256 of the value the account lookup sees ({@link SignInIdentifier}); passwords
 * never.
 */
@Repository
public class LoginAttempts {

    /** Outcomes that count as failures of a password sign-in. */
    private static final String FAILURES = "('BAD_CREDENTIALS', 'DISABLED', 'REVOKED')";
    /**
     * Checks of a password that count for the lockout of its identifier: sign-ins, the current password of a
     * password change and the Google re-authentication of a first password ({@code PASSWORD_SET}). The network throttle counts sign-ins only: a change names one account (the token's).
     */
    private static final String PASSWORD_CHECKS = "('PASSWORD', 'PASSWORD_CHANGE', 'PASSWORD_SET')";
    /** The checks of {@link #PASSWORD_CHECKS} that a signed-in person makes for their own account. */
    private static final String OWN_PASSWORD_CHECKS = "('PASSWORD_CHANGE', 'PASSWORD_SET')";

    /** At most one refusal row per identifier, network and outcome in this time ({@link #recordRefusal}). */
    static final Duration REFUSAL_JOURNAL_INTERVAL = Duration.ofMinutes(1);
    private static final int PURGE_BATCH = 5_000;

    private final JdbcClient jdbc;

    public LoginAttempts(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    public void record(Method method, byte[] identifierHash, UUID accountId, ClientAddress address, Outcome outcome,
            Instant at) {
        record(method, identifierHash, accountId, address, null, outcome, at);
    }

    /** {@code deviceHash}: the token hash of a trusted device ({@link LoginDevices}), or {@code null}. */
    public void record(Method method, byte[] identifierHash, UUID accountId, ClientAddress address, byte[] deviceHash,
            Outcome outcome, Instant at) {
        record(method, identifierHash, accountId, address, deviceHash, null, outcome, at);
    }

    /**
     * {@code browserHash}: the pre-sign-in browser session of an attempt from a shared network
     * ({@link Key#browser()}), or {@code null}.
     */
    public void record(Method method, byte[] identifierHash, UUID accountId, ClientAddress address, byte[] deviceHash,
            byte[] browserHash, Outcome outcome, Instant at) {
        jdbc.sql("""
                INSERT INTO login_attempt (occurred_at, method, identifier_hash, account_id, ip, ip_prefix, device_hash,
                                           browser_hash, outcome)
                VALUES (?, ?, ?, ?, ?::inet, ?::cidr, ?, ?, ?)
                """)
                .params(Timestamp.from(at), method.name(), identifierHash, accountId, address.ip(), address.prefix(),
                        deviceHash, browserHash, outcome.name())
                .update();
    }

    /**
     * Journals a refused sign-in ({@code LOCKED} or {@code THROTTLED}) unless the same identifier was refused with
     * the same outcome from the same network within {@link #REFUSAL_JOURNAL_INTERVAL}. A refusal costs no BCrypt,
     * so a script repeats it many times a second; one row per refusal would only grow the journal (and the work of
     * every later {@link #stats}). The log still has every refusal.
     *
     * @return whether a row was written
     */
    public boolean recordRefusal(Key key, ClientAddress address, Outcome outcome, Instant at) {
        return jdbc.sql(address.prefix() == null ? REFUSAL_WITHOUT_NETWORK : REFUSAL_FROM_NETWORK)
                .param("at", Timestamp.from(at))
                .param("hash", key.identifier())
                .param("ip", address.ip())
                .param("prefix", address.prefix())
                .param("device", key.device())
                .param("browser", key.browser())
                .param("outcome", outcome.name())
                .param("since", Timestamp.from(at.minus(REFUSAL_JOURNAL_INTERVAL)))
                .update() > 0;
    }

    /** {@link #recordRefusal}: a refused attempt from a known network, unless one was journalled recently. */
    private static final String REFUSAL_FROM_NETWORK = """
            INSERT INTO login_attempt (occurred_at, method, identifier_hash, account_id, ip, ip_prefix, device_hash,
                                       browser_hash, outcome)
            SELECT :at, 'PASSWORD', :hash, NULL, :ip::inet, :prefix::cidr, :device::bytea, :browser::bytea, :outcome
             WHERE NOT EXISTS (SELECT 1 FROM login_attempt
                                WHERE identifier_hash = :hash AND ip_prefix = :prefix::cidr AND outcome = :outcome
                                  AND occurred_at > :since)
            """;

    /** {@link #recordRefusal} without a client address: the same, over refusals that had none either. */
    private static final String REFUSAL_WITHOUT_NETWORK = """
            INSERT INTO login_attempt (occurred_at, method, identifier_hash, account_id, ip, ip_prefix, device_hash,
                                       browser_hash, outcome)
            SELECT :at, 'PASSWORD', :hash, NULL, :ip::inet, :prefix::cidr, :device::bytea, :browser::bytea, :outcome
             WHERE NOT EXISTS (SELECT 1 FROM login_attempt
                                WHERE identifier_hash = :hash AND ip_prefix IS NULL AND outcome = :outcome
                                  AND occurred_at > :since)
            """;

    /**
     * The account's own password checks only ({@code PASSWORD_CHANGE}, {@code PASSWORD_SET}), from all networks: the
     * token names the account, so another network is no new budget, and failures of the sign-in page, which anybody
     * can make, are not in it. {@code identifierFailures} are the same checks within the slowdown window.
     */
    public LockoutPolicy.Stats ownPasswordStats(UUID accountId, byte[] identifierHash, Instant now,
            AuthServerProperties.Lockout lockout) {
        StatsQuery query = ownPasswordStatsQuery(accountId, identifierHash, now, lockout);
        return jdbc.sql(query.sql()).params(query.params()).query((rs, row) -> {
                    Timestamp last = rs.getTimestamp("last_failure");
                    return new LockoutPolicy.Stats(rs.getInt("key_failures"), last == null ? null : last.toInstant(),
                            rs.getInt("identifier_failures"), 0, false);
                })
                .single();
    }

    /**
     * Failures are found by the account and the last success by its identifier too: those are the partial indexes of
     * V1_105 ({@code device_hash IS NULL}, as all these checks are recorded, is a condition of the first one).
     */
    StatsQuery ownPasswordStatsQuery(UUID accountId, byte[] identifierHash, Instant now,
            AuthServerProperties.Lockout lockout) {
        String sql = """
                WITH last_success AS (
                    SELECT coalesce(max(occurred_at), '-infinity'::timestamptz) AS at FROM login_attempt
                     WHERE identifier_hash = :hash AND account_id = :account AND method IN %2$s AND outcome = 'SUCCESS'
                       AND occurred_at > :keySince)
                SELECT count(*) FILTER (WHERE occurred_at > greatest(:keySince, last_success.at)) AS key_failures,
                       max(occurred_at) FILTER (WHERE occurred_at > greatest(:keySince, last_success.at)) AS last_failure,
                       count(*) FILTER (WHERE occurred_at > :globalSince) AS identifier_failures
                  FROM login_attempt, last_success
                 WHERE account_id = :account AND method IN %2$s AND outcome IN %1$s AND device_hash IS NULL
                   AND occurred_at > least(:keySince::timestamptz, :globalSince::timestamptz)
                """.formatted(FAILURES, OWN_PASSWORD_CHECKS);
        return new StatsQuery(sql, Map.of("account", accountId, "hash", identifierHash,
                "keySince", Timestamp.from(now.minus(lockout.window())),
                "globalSince", Timestamp.from(now.minus(lockout.slowdownWindow()))));
    }

    /**
     * What the lockout rules need about one password attempt (DESIGN §4.3). Without a trusted device the key is
     * (identifier, network) over attempts that came without one, and on a shared network (identifier, network,
     * browser session); with a device the key is the device. The identifier count takes only attempts without a
     * trusted device, of the account when the identifier names one (its username and e-mail share one budget);
     * the network count is not taken on a shared network.
     */
    public LockoutPolicy.Stats stats(Key key, Instant now, AuthServerProperties.Lockout lockout) {
        StatsQuery query = statsQuery(key, now, lockout);
        var statement = jdbc.sql(query.sql());
        for (var param : query.params().entrySet()) {
            statement = statement.param(param.getKey(), param.getValue());
        }
        return statement.query((rs, row) -> {
                    Timestamp last = rs.getTimestamp("last_failure");
                    return new LockoutPolicy.Stats(rs.getInt("key_failures"), last == null ? null : last.toInstant(),
                            rs.getInt("identifier_failures"), rs.getInt("network_identifiers"), key.device() != null);
                })
                .single();
    }

    /**
     * The statistics query. Every subquery is bounded in time and filters on the outcome first: the partial
     * indexes of V1_105 hold only failures (or successes), so refused attempts, however many, are never read.
     * Plain equality on {@code ip_prefix} (and {@code IS NULL} without a prefix): {@code IS NOT DISTINCT FROM}
     * cannot use an index.
     */
    StatsQuery statsQuery(Key key, Instant now, AuthServerProperties.Lockout lockout) {
        Map<String, Object> params = new LinkedHashMap<>();
        params.put("hash", key.identifier());
        params.put("keySince", Timestamp.from(now.minus(lockout.window())));
        params.put("globalSince", Timestamp.from(now.minus(lockout.slowdownWindow())));
        params.put("networkSince", Timestamp.from(now.minus(lockout.networkWindow())));
        String keyCondition;
        if (key.device() != null) {
            keyCondition = "identifier_hash = :hash AND device_hash = :device";
            params.put("device", key.device());
        } else {
            keyCondition = "identifier_hash = :hash AND device_hash IS NULL AND "
                    + (key.prefix() == null ? "ip_prefix IS NULL" : "ip_prefix = :prefix::cidr");
            if (key.sharedNetwork()) {
                keyCondition += key.browser() == null ? " AND browser_hash IS NULL" : " AND browser_hash = :browser";
                if (key.browser() != null) {
                    params.put("browser", key.browser());
                }
            }
        }
        if (key.prefix() != null) {
            params.put("prefix", key.prefix());
        }
        String identifierCondition = "identifier_hash = :hash";
        if (key.account() != null) {
            identifierCondition = "(identifier_hash = :hash OR account_id = :account)";
            params.put("account", key.account());
        }
        String network = key.prefix() == null || key.sharedNetwork() ? "0" : """
                (SELECT count(DISTINCT identifier_hash) FROM login_attempt
                  WHERE ip_prefix = :prefix::cidr AND method = 'PASSWORD' AND outcome IN %s
                    AND device_hash IS NULL AND occurred_at > :networkSince)""".formatted(FAILURES);
        String sql = """
                WITH last_success AS (
                    SELECT coalesce(max(occurred_at), '-infinity'::timestamptz) AS at FROM login_attempt
                     WHERE %2$s AND outcome = 'SUCCESS' AND occurred_at > :keySince)
                SELECT (SELECT count(*) FROM login_attempt, last_success
                         WHERE %2$s AND method IN %3$s AND outcome IN %1$s
                           AND occurred_at > greatest(:keySince, last_success.at)) AS key_failures,
                       (SELECT max(occurred_at) FROM login_attempt, last_success
                         WHERE %2$s AND method IN %3$s AND outcome IN %1$s
                           AND occurred_at > greatest(:keySince, last_success.at)) AS last_failure,
                       (SELECT count(*) FROM login_attempt
                         WHERE %4$s AND method IN %3$s AND outcome IN %1$s
                           AND device_hash IS NULL AND occurred_at > :globalSince) AS identifier_failures,
                       %5$s AS network_identifiers
                """.formatted(FAILURES, keyCondition, PASSWORD_CHECKS, identifierCondition, network);
        return new StatsQuery(sql, params);
    }

    /**
     * The global gate of an identifier: {@code true} for at most one caller per {@code delay}. The row is taken
     * by one atomic upsert, so parallel attempts cannot pass together.
     */
    public boolean passGate(byte[] identifierHash, Instant now, Duration delay) {
        return jdbc.sql("""
                INSERT INTO login_gate (identifier_hash, next_attempt_at) VALUES (:hash, :next)
                ON CONFLICT (identifier_hash) DO UPDATE SET next_attempt_at = EXCLUDED.next_attempt_at
                 WHERE login_gate.next_attempt_at <= :now
                RETURNING 1
                """)
                .param("hash", identifierHash)
                .param("next", Timestamp.from(now.plus(delay)))
                .param("now", Timestamp.from(now))
                .query(Integer.class).optional().isPresent();
    }

    /** Deletes journal rows older than {@code retention}; returns how many. */
    public int purgeOlderThan(Instant cutoff) {
        jdbc.sql("DELETE FROM login_gate WHERE next_attempt_at < ?").param(Timestamp.from(cutoff)).update();
        // порціями: кожен DELETE короткий і вкладається в statement_timeout бази auth
        int total = 0;
        int removed;
        do {
            removed = jdbc.sql("""
                    DELETE FROM login_attempt WHERE id IN (
                        SELECT id FROM login_attempt WHERE occurred_at < ? LIMIT %d)
                    """.formatted(PURGE_BATCH)).param(Timestamp.from(cutoff)).update();
            total += removed;
        } while (removed == PURGE_BATCH);
        return total;
    }

    /**
     * The key of the global gate ({@code login_gate}): the account when the identifier names one, so its username
     * and e-mail share one gate, otherwise the identifier hash (unknown identifiers behave the same as before).
     */
    public static byte[] gateKey(byte[] identifierHash, UUID accountId) {
        return accountId == null ? identifierHash : sha256("account:" + accountId);
    }

    /** SHA-256 of the identifier normalised exactly like the account lookup ({@link SignInIdentifier}). */
    public static byte[] hash(String identifier) {
        return sha256(Objects.requireNonNullElse(SignInIdentifier.normalise(identifier), ""));
    }

    static byte[] sha256(String value) {
        try {
            return MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8));
        } catch (NoSuchAlgorithmException ex) {
            throw new IllegalStateException(ex);
        }
    }

    /**
     * Whom a password attempt is counted for.
     *
     * @param identifier SHA-256 of the typed identifier ({@link #hash})
     * @param account the account the identifier names, or {@code null} (unknown or implausible identifier)
     * @param prefix the client's network ({@link ClientAddress#prefix()}), or {@code null}
     * @param device the token hash of a trusted device, or {@code null}
     * @param browser SHA-256 of the pre-sign-in browser session on a shared network, or {@code null}
     * @param sharedNetwork the client is on a network listed in {@code app.auth.lockout.shared-networks}
     */
    public record Key(byte[] identifier, UUID account, String prefix, byte[] device, byte[] browser,
            boolean sharedNetwork) {

        @Override
        public boolean equals(Object other) {
            return other instanceof Key that && Arrays.equals(identifier, that.identifier)
                    && Objects.equals(account, that.account) && Objects.equals(prefix, that.prefix)
                    && Arrays.equals(device, that.device) && Arrays.equals(browser, that.browser)
                    && sharedNetwork == that.sharedNetwork;
        }

        @Override
        public int hashCode() {
            return Objects.hash(Arrays.hashCode(identifier), account, prefix, Arrays.hashCode(device),
                    Arrays.hashCode(browser), sharedNetwork);
        }

        /** Hashes are not printed: they identify a person's identifier, device or browser. */
        @Override
        public String toString() {
            return "Key[account=" + account + ", prefix=" + prefix + ", device=" + (device != null)
                    + ", browser=" + (browser != null) + ", sharedNetwork=" + sharedNetwork + "]";
        }
    }

    /** SQL text and named parameters of {@link #stats}; package-private for the plan test. */
    record StatsQuery(String sql, Map<String, Object> params) {
    }

    /**
     * {@code PASSWORD_CHANGE}: the current password checked by a signed-in person changing it (V1_103);
     * {@code PASSWORD_SET}: a Google-only account setting its first password, whose proof is a fresh Google
     * re-authentication of this browser's session ({@code BAD_CREDENTIALS} = that proof was missing or stale; V1_104).
     */
    public enum Method { PASSWORD, GOOGLE, PASSWORD_CHANGE, PASSWORD_SET }

    public enum Outcome {
        SUCCESS, BAD_CREDENTIALS, LOCKED, THROTTLED, DISABLED, REVOKED, NOT_ALLOWED, DOMAIN_MISMATCH,
        EMAIL_UNVERIFIED, IDENTITY_CONFLICT, PROVIDER_ERROR
    }
}
