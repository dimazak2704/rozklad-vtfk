package ua.vtc.rozklad.core.contingent.internal.account;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.UUID;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import ua.vtc.rozklad.core.contingent.internal.account.AccountLifecycleJob.Decision;
import ua.vtc.rozklad.core.contingent.internal.account.StudentAccountStore.DisabledBy;
import ua.vtc.rozklad.core.contingent.internal.account.StudentAccountStore.LifecycleRow;
import ua.vtc.rozklad.core.identity.AccountProvisioning.AccountState;

/** The decision table of the student account lifecycle (DEC-20). */
class AccountLifecycleJobTest {

    @ParameterizedTest(name = "{0}")
    @CsvSource(nullValues = "-", textBlock = """
            # case,                                   marker,    state,     spans, studying, upcoming, recent, decision
            studying stays,                           -,         SIGNED_IN, true,  true,     false,    false,  NONE
            expelled inside the grace stays,          -,         SIGNED_IN, true,  false,    false,    true,   NONE
            expelled after the grace is disabled,     -,         GRANTED,   true,  false,    false,    false,  DISABLE
            a recorded return keeps it on,            -,         SIGNED_IN, true,  false,    true,     false,  NONE
            never enrolled is left alone,             -,         GRANTED,   false, false,    false,    false,  NONE
            disabled elsewhere is not taken over,     -,         DISABLED,  true,  false,    false,    false,  NONE
            a lost account is skipped,                -,         NONE,      true,  false,    false,    false,  NONE
            lifecycle-disabled returns and is enabled, LIFECYCLE, DISABLED,  true,  true,     false,    false,  ENABLE
            lifecycle-disabled waits for the return,  LIFECYCLE, DISABLED,  true,  false,    true,     false,  NONE
            a missed disable is repeated,             LIFECYCLE, GRANTED,   true,  false,    false,    false,  DISABLE
            an admin's switch-off is never lifted,    ADMIN,     DISABLED,  true,  true,     false,    false,  NONE
            an admin's switch-off is never redone,    ADMIN,     GRANTED,   true,  false,    false,    false,  NONE
            """)
    void decides(String name, DisabledBy marker, AccountState state, boolean spans, boolean studying,
                 boolean upcoming, boolean recent, Decision decision) {
        LifecycleRow row = new LifecycleRow(UUID.randomUUID(), UUID.randomUUID(), marker, spans, studying, upcoming,
                recent);

        assertThat(AccountLifecycleJob.decide(row, state)).isEqualTo(decision);
    }
}
