package ua.vtc.rozklad.auth.account;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;

/** The actor of an account change goes to the log and to the {@code *_by} columns. */
class AccountActorTest {

    @Test
    void anActorCannotForgeALogLine() {
        assertThat(AccountAdministration.actor("admin\nINFO account 1 deleted by root"))
                .isEqualTo("admin_INFO account 1 deleted by root");
        assertThat(AccountAdministration.actor(" admin\r\t ")).isEqualTo("admin");
        assertThat(AccountAdministration.actor("ad\u0007min")).isEqualTo("ad_min");
    }

    @Test
    void aMissingActorIsCore() {
        assertThat(AccountAdministration.actor(null)).isEqualTo("rozklad-core");
        assertThat(AccountAdministration.actor("  ")).isEqualTo("rozklad-core");
    }
}
