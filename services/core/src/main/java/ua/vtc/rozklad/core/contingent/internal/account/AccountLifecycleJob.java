package ua.vtc.rozklad.core.contingent.internal.account;

import java.time.Clock;
import java.time.Duration;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import ua.vtc.rozklad.core.contingent.internal.account.StudentAccountStore.DisabledBy;
import ua.vtc.rozklad.core.contingent.internal.account.StudentAccountStore.LifecycleRow;
import ua.vtc.rozklad.core.identity.AccountProvisioning;
import ua.vtc.rozklad.core.identity.AccountProvisioning.AccountState;

/**
 * The student account lifecycle (DEC-20), every night: an account whose student's studies ended more than the grace
 * period ago (30 days, {@code app.contingent.account-grace}) — expelled, graduated or on leave, with no span covering
 * today and none ahead — is switched off; an account the job switched off is switched on again once a span covers
 * today (return from leave, re-enrolment). An account an admin switched off is never touched, and a student who never
 * had a group is left alone.
 *
 * <p>Idempotent and self-healing: the marker is written before {@code auth} is told to disable, and lifted only after
 * {@code auth} enabled, so a failed call is repeated on the next run. One student's failure never stops the others.
 */
@Component
class AccountLifecycleJob {

    enum Decision { NONE, DISABLE, ENABLE }

    /** How many accounts the run switched off, switched on and failed to change. */
    record Result(int disabled, int enabled, int failed) {
    }

    private static final Logger log = LoggerFactory.getLogger(AccountLifecycleJob.class);

    private final StudentAccountStore store;
    private final AccountProvisioning provisioning;
    private final TransactionTemplate writes;
    private final TransactionTemplate reads;
    private final Clock clock;
    private final Duration grace;

    AccountLifecycleJob(StudentAccountStore store, AccountProvisioning provisioning,
                        PlatformTransactionManager transactions, Clock clock,
                        @Value("${app.contingent.account-grace:P30D}") Duration grace) {
        this.store = store;
        this.provisioning = provisioning;
        this.writes = new TransactionTemplate(transactions);
        this.reads = new TransactionTemplate(transactions);
        this.reads.setReadOnly(true);
        this.clock = clock;
        this.grace = grace;
    }

    @Scheduled(cron = "${app.contingent.account-lifecycle-cron:0 45 3 * * *}", zone = "Europe/Kyiv")
    void nightly() {
        try {
            Result result = run();
            if (result.disabled() + result.enabled() + result.failed() > 0) {
                log.info("Student account lifecycle: {} disabled, {} enabled, {} failed", result.disabled(),
                        result.enabled(), result.failed());
            }
        } catch (RuntimeException failed) {
            // auth недоступний: наступний запуск повторить усе, бо стан не змінювався
            log.warn("Student account lifecycle skipped: {}", failed.getMessage());
        }
    }

    Result run() {
        LocalDate today = LocalDate.now(clock);
        LocalDate graceFrom = today.minusDays(grace.toDays());
        List<LifecycleRow> rows = reads.execute(status -> store.lifecycleRows(today, graceFrom));
        List<LifecycleRow> candidates = rows.stream().filter(AccountLifecycleJob::mayChange).toList();
        if (candidates.isEmpty()) {
            return new Result(0, 0, 0);
        }
        Map<UUID, AccountState> states = provisioning.states(candidates.stream().map(LifecycleRow::accountId).toList());
        int disabled = 0;
        int enabled = 0;
        int failed = 0;
        for (LifecycleRow row : candidates) {
            Decision decision = decide(row, states.getOrDefault(row.accountId(), AccountState.NONE));
            try {
                switch (decision) {
                    case DISABLE -> {
                        if (disable(row)) {
                            disabled++;
                        }
                    }
                    case ENABLE -> {
                        enable(row);
                        enabled++;
                    }
                    case NONE -> {
                        // нічого не змінюється
                    }
                }
            } catch (RuntimeException error) {
                failed++;
                log.warn("Student account lifecycle failed for student {}: {}", row.studentId(), error.getMessage());
            }
        }
        return new Result(disabled, enabled, failed);
    }

    /** Rows that may need a change; the rest cost no call to {@code auth}. */
    private static boolean mayChange(LifecycleRow row) {
        return row.disabledBy() == DisabledBy.LIFECYCLE || row.disabledBy() == null && ended(row);
    }

    /** The studies ended more than the grace period ago and nothing is ahead. */
    private static boolean ended(LifecycleRow row) {
        return row.hasSpans() && !row.studying() && !row.upcoming() && !row.recent();
    }

    static Decision decide(LifecycleRow row, AccountState state) {
        if (row.disabledBy() == DisabledBy.ADMIN || state == AccountState.NONE) {
            return Decision.NONE;
        }
        if (row.disabledBy() == DisabledBy.LIFECYCLE) {
            if (row.studying()) {
                return Decision.ENABLE;
            }
            // позначка є, а auth досі пускає: минулий запуск не достукався до auth
            return state == AccountState.DISABLED ? Decision.NONE : Decision.DISABLE;
        }
        // обліковий запис, вимкнений поза ядром (наприклад, у «Доступах»), життєвий цикл не перехоплює
        return ended(row) && state != AccountState.DISABLED ? Decision.DISABLE : Decision.NONE;
    }

    /** {@code false} when the student's link or marker changed meanwhile (an admin acted): nothing is done. */
    private boolean disable(LifecycleRow row) {
        if (row.disabledBy() == null) {
            boolean marked = Boolean.TRUE.equals(writes.execute(status -> store.markDisabled(row.studentId(),
                    row.accountId(), DisabledBy.LIFECYCLE, clock.instant(), true)));
            if (!marked) {
                return false;
            }
        }
        provisioning.disable(row.accountId());
        return true;
    }

    private void enable(LifecycleRow row) {
        provisioning.enable(row.accountId());
        writes.executeWithoutResult(status -> store.clearDisabled(row.studentId(), row.accountId(),
                DisabledBy.LIFECYCLE));
    }
}
