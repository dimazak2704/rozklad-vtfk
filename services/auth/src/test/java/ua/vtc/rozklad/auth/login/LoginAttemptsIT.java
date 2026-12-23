package ua.vtc.rozklad.auth.login;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Instant;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.simple.JdbcClient;
import ua.vtc.rozklad.auth.config.AuthServerProperties;
import ua.vtc.rozklad.auth.support.AuthIntegrationTest;
import ua.vtc.rozklad.auth.support.Browsers;
import ua.vtc.rozklad.auth.support.TestAccounts;

/**
 * The sign-in journal under load: the statistics of every attempt must not read refused attempts (a script makes
 * them for free), refusals are journalled once a minute, and an account's username and e-mail share one budget.
 */
@AuthIntegrationTest
class LoginAttemptsIT {

    private static final Pattern REMOVED = Pattern.compile("\"Rows Removed by Filter\": (\\d+)");

    @Autowired
    private LoginAttempts attempts;

    @Autowired
    private JdbcClient jdbc;

    @Autowired
    private AuthServerProperties properties;

    @Autowired
    private Browsers browsers;

    @Autowired
    private TestAccounts accounts;

    @Test
    void theStatisticsOfAnAttemptDoNotReadTheRefusalsOfItsKey() {
        byte[] hash = LoginAttempts.hash("flooded-" + System.nanoTime());
        // 90 днів відмов скрипта з однієї мережі (LOCKED/THROTTLED) і жодного успіху;
        // мережа своя, бо інші тести пишуть невдачі з 203.0.113.x
        jdbc.sql("""
                INSERT INTO login_attempt (occurred_at, method, identifier_hash, ip, ip_prefix, outcome)
                SELECT now() - (n || ' minutes')::interval, 'PASSWORD', ?, '203.0.120.9'::inet, '203.0.120.0/24'::cidr,
                       CASE WHEN n % 2 = 0 THEN 'LOCKED' ELSE 'THROTTLED' END
                  FROM generate_series(1, 60000) AS n
                """).param(hash).update();
        jdbc.sql("ANALYZE login_attempt").update();
        try {
            var key = new LoginAttempts.Key(hash, null, "203.0.120.0/24", null, null, false);
            LoginAttempts.StatsQuery query = attempts.statsQuery(key, Instant.now(), properties.lockout());

            assertReadsNoRefusals(query);
            assertThat(attempts.stats(key, Instant.now(), properties.lockout()))
                    .isEqualTo(new LockoutPolicy.Stats(0, null, 0, 0, false));
        } finally {
            jdbc.sql("DELETE FROM login_attempt WHERE identifier_hash = ?").param(hash).update();
        }
    }

    @Test
    void theStatisticsOfAnOwnPasswordCheckDoNotReadTheRefusalsOfTheAccount() {
        TestAccounts.Created teacher = accounts.teacher();
        byte[] hash = LoginAttempts.hash(teacher.username());
        jdbc.sql("""
                INSERT INTO login_attempt (occurred_at, method, identifier_hash, account_id, ip, ip_prefix, outcome)
                SELECT now() - (n || ' seconds')::interval, 'PASSWORD_CHANGE', ?, ?, '203.0.121.9'::inet,
                       '203.0.121.0/24'::cidr, 'LOCKED'
                  FROM generate_series(1, 40000) AS n
                """).param(hash).param(teacher.id()).update();
        jdbc.sql("ANALYZE login_attempt").update();
        try {
            assertReadsNoRefusals(attempts.ownPasswordStatsQuery(teacher.id(), hash, Instant.now(),
                    properties.lockout()));
            assertThat(attempts.ownPasswordStats(teacher.id(), hash, Instant.now(), properties.lockout()))
                    .isEqualTo(new LockoutPolicy.Stats(0, null, 0, 0, false));
        } finally {
            jdbc.sql("DELETE FROM login_attempt WHERE identifier_hash = ?").param(hash).update();
        }
    }

    private void assertReadsNoRefusals(LoginAttempts.StatsQuery query) {
        String plan = jdbc.sql("EXPLAIN (ANALYZE, FORMAT JSON) " + query.sql()).params(query.params())
                .query(String.class).single();

        long removed = 0;
        Matcher matcher = REMOVED.matcher(plan);
        while (matcher.find()) {
            removed += Long.parseLong(matcher.group(1));
        }
        assertThat(plan).doesNotContain("\"Node Type\": \"Seq Scan\"");
        assertThat(removed).as("rows read and thrown away").isLessThan(100);
    }

    @Test
    void aRefusalIsJournalledOncePerMinutePerIdentifierNetworkAndOutcome() {
        byte[] hash = LoginAttempts.hash("refused-" + System.nanoTime());
        var key = new LoginAttempts.Key(hash, null, "203.0.114.0/24", null, null, false);
        ClientAddress address = ClientAddress.parse("203.0.114.7");
        Instant now = Instant.now();

        assertThat(attempts.recordRefusal(key, address, LoginAttempts.Outcome.LOCKED, now)).isTrue();
        assertThat(attempts.recordRefusal(key, address, LoginAttempts.Outcome.LOCKED, now.plusSeconds(30))).isFalse();
        assertThat(attempts.recordRefusal(key, address, LoginAttempts.Outcome.THROTTLED, now.plusSeconds(30))).isTrue();
        assertThat(attempts.recordRefusal(key, ClientAddress.parse("203.0.115.7"), LoginAttempts.Outcome.LOCKED,
                now.plusSeconds(30))).as("another network").isTrue();
        assertThat(attempts.recordRefusal(key, address, LoginAttempts.Outcome.LOCKED, now.plusSeconds(61))).isTrue();
        assertThat(attempts.recordRefusal(new LoginAttempts.Key(hash, null, null, null, null, false),
                ClientAddress.parse(null), LoginAttempts.Outcome.LOCKED, now)).as("no address").isTrue();

        assertThat(jdbc.sql("SELECT count(*) FROM login_attempt WHERE identifier_hash = ?").param(hash)
                .query(Long.class).single()).isEqualTo(5);
    }

    @Test
    void theUsernameAndTheEmailOfAnAccountShareOneBudget() {
        TestAccounts.Created teacher = accounts.teacher();
        browsers.open("203.0.116.7").signIn(teacher.email(), "wrong-1");
        browsers.open("203.0.117.7").signIn(teacher.email(), "wrong-2");
        browsers.open("203.0.118.7").signIn(teacher.username(), "wrong-3");
        byte[] username = LoginAttempts.hash(teacher.username());

        var ofAccount = new LoginAttempts.Key(username, teacher.id(), "203.0.119.0/24", null, null, false);
        var ofIdentifier = new LoginAttempts.Key(username, null, "203.0.119.0/24", null, null, false);

        assertThat(attempts.stats(ofAccount, Instant.now(), properties.lockout()).identifierFailures()).isEqualTo(3);
        assertThat(attempts.stats(ofIdentifier, Instant.now(), properties.lockout()).identifierFailures()).isEqualTo(1);
    }

    @Test
    void aSlowQueryOfTheServiceIsCutOff() {
        assertThat(jdbc.sql("SHOW statement_timeout").query(String.class).single()).isEqualTo("5s");
    }
}
