package ua.vtc.rozklad.auth.account;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.time.Duration;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.transaction.support.TransactionTemplate;
import ua.vtc.rozklad.auth.account.AccountAdministration.AccountPatch;
import ua.vtc.rozklad.auth.account.AccountRuleException.Rule;
import ua.vtc.rozklad.auth.support.AuthIntegrationTest;
import ua.vtc.rozklad.auth.support.TestAccounts;

/**
 * DEC-07 under concurrency: a new password and a role change that adds STUDENT serialise on the account row, so
 * a Google-only teacher who becomes a student never ends up with a password.
 */
@AuthIntegrationTest
class StudentPasswordRaceIT {

    private static final String STRONG = "Lviv-Rivne-Kharkiv-2026";

    @Autowired
    private AccountAdministration administration;

    @Autowired
    private TestAccounts accounts;

    @Autowired
    private JdbcClient jdbc;

    @Autowired
    private TransactionTemplate transactions;

    @Test
    void aPasswordThatWaitsForAParallelSwitchToStudentIsRefused() throws Exception {
        UUID id = accounts.grant("TEACHER", TestAccounts.email("vtc.vn.ua")).id();
        CountDownLatch switched = new CountDownLatch(1);
        CountDownLatch release = new CountDownLatch(1);

        // перша транзакція додає STUDENT і тримає рядок, доки тест не відпустить її
        CompletableFuture<Void> roleChange = CompletableFuture.runAsync(() -> transactions.executeWithoutResult(s -> {
            administration.update(id, new AccountPatch(null, null, null, Set.of(Roles.STUDENT)), "test");
            switched.countDown();
            await(release);
        }));
        assertThat(switched.await(10, TimeUnit.SECONDS)).isTrue();
        CompletableFuture<Void> password = CompletableFuture.runAsync(
                () -> administration.setPassword(id, STRONG, "test"));
        waitUntilBlocked(id);
        release.countDown();

        roleChange.get(10, TimeUnit.SECONDS);
        assertThatThrownBy(() -> password.get(10, TimeUnit.SECONDS)).hasCauseInstanceOf(AccountRuleException.class)
                .cause().satisfies(cause -> assertThat(((AccountRuleException) cause).rule())
                        .isEqualTo(Rule.STUDENT_GOOGLE_ONLY));
        assertThat(jdbc.sql("SELECT password_hash IS NULL FROM account WHERE id = ?").param(id).query(Boolean.class)
                .single()).isTrue();
    }

    /** The password transaction waits on a row lock of the account (it read nothing stale before that). */
    private void waitUntilBlocked(UUID id) throws InterruptedException {
        long deadline = System.nanoTime() + Duration.ofSeconds(10).toNanos();
        while (System.nanoTime() < deadline) {
            Long waiting = jdbc.sql("SELECT count(*) FROM pg_locks WHERE NOT granted").query(Long.class).single();
            if (waiting > 0) {
                return;
            }
            Thread.sleep(20);
        }
        throw new AssertionError("setPassword of " + id + " never waited for the role change");
    }

    private static void await(CountDownLatch latch) {
        try {
            if (!latch.await(10, TimeUnit.SECONDS)) {
                throw new IllegalStateException("not released");
            }
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException(interrupted);
        }
    }
}
