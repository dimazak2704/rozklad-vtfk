package ua.vtc.rozklad.auth.seed;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.time.Clock;
import java.time.Instant;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.transaction.support.TransactionTemplate;
import ua.vtc.rozklad.auth.account.Account;
import ua.vtc.rozklad.auth.account.AccountRepository;
import ua.vtc.rozklad.auth.account.PasswordPolicy;
import ua.vtc.rozklad.auth.config.AuthServerProperties.DemoAccount;
import ua.vtc.rozklad.auth.support.AuthIntegrationTest;
import ua.vtc.rozklad.auth.support.PropertiesFixture;

/**
 * Demo teachers for the defense on the server: created and switched by {@code DEMO_TEACHER_PASSWORD}, never
 * touching real or revoked accounts. Each test uses its own ids and names in the shared database.
 */
@AuthIntegrationTest
class ServerDemoAccountsIT {

    private static final String PASSWORD = "demo-pass-2026-x";

    @Autowired
    private AccountRepository accounts;

    @Autowired
    private PasswordPolicy policy;

    @Autowired
    private PasswordEncoder passwordEncoder;

    @Autowired
    private TransactionTemplate transactions;

    @Autowired
    private JdbcClient jdbc;

    private DemoAccount teacher;
    private DemoAccount admin;
    private ServerDemoAccounts seed;

    @BeforeEach
    void setUp() {
        String suffix = Long.toString(System.nanoTime(), 36);
        teacher = new DemoAccount(UUID.randomUUID(), "demo-t" + suffix, "demo-t" + suffix + "@rozklad.local",
                "Демо викладач", "TEACHER", null);
        admin = new DemoAccount(UUID.randomUUID(), "demo-a" + suffix, "demo-a" + suffix + "@rozklad.local",
                "Демо адміністратор", "ADMIN", null);
        seed = new ServerDemoAccounts(PropertiesFixture.prod().demoAccounts(List.of(teacher, admin)).build(),
                accounts, policy, passwordEncoder, transactions, Clock.systemUTC());
    }

    @Test
    void createsOnlyTheTeachersAsDemoAccountsWithThePassword() {
        seed.apply(PASSWORD);

        Account created = accounts.findById(teacher.id()).orElseThrow();
        assertThat(created.demo()).isTrue();
        assertThat(created.enabled()).isTrue();
        assertThat(created.roles()).containsExactly("TEACHER");
        assertThat(passwordEncoder.matches(PASSWORD, created.passwordHash())).isTrue();
        assertThat(accounts.findById(admin.id())).isEmpty();
    }

    @Test
    void emptyPasswordTurnsDemoAccountsOffAndSignsThemOutAndANewPasswordTurnsThemOnAgain() {
        seed.apply(PASSWORD);
        openSession();

        seed.apply("");

        Account off = accounts.findById(teacher.id()).orElseThrow();
        assertThat(off.enabled()).isFalse();
        assertThat(off.disabledReason()).isEqualTo("DEMO_OFF");
        assertThat(openSessions()).isZero();

        seed.apply("another-demo-2026");

        Account on = accounts.findById(teacher.id()).orElseThrow();
        assertThat(on.enabled()).isTrue();
        assertThat(on.disabledReason()).isNull();
        assertThat(passwordEncoder.matches("another-demo-2026", on.passwordHash())).isTrue();
    }

    /** The shared password leaked and was changed: whoever signed in with the old one must not stay in. */
    @Test
    void aChangedPasswordEndsTheSessionsOpenedWithTheOldOneAndTheSamePasswordKeepsThem() {
        seed.apply(PASSWORD);
        openSession();

        seed.apply(PASSWORD);
        assertThat(openSessions()).as("a restart with the same password signs nobody out").isEqualTo(1);

        seed.apply("another-demo-2026");
        assertThat(openSessions()).isZero();
    }

    private void openSession() {
        long now = System.currentTimeMillis();
        jdbc.sql("""
                INSERT INTO spring_session (primary_id, session_id, creation_time, last_access_time,
                                            max_inactive_interval, expiry_time, principal_name)
                VALUES (?, ?, ?, ?, 1800, ?, ?)
                """).params(UUID.randomUUID().toString(), UUID.randomUUID().toString(), now, now, now + 1_800_000,
                        teacher.id().toString())
                .update();
    }

    private long openSessions() {
        return jdbc.sql("SELECT count(*) FROM spring_session WHERE principal_name = ?")
                .param(teacher.id().toString()).query(Long.class).single();
    }

    @Test
    void aRevokedDemoAccountStaysRevoked() {
        seed.apply(PASSWORD);
        accounts.disable(teacher.id(), Account.REVOKED, Instant.now(), "test");

        seed.apply(PASSWORD);

        assertThat(accounts.findById(teacher.id()).orElseThrow().revoked()).isTrue();
    }

    @Test
    void anAccountThatIsNotADemoOneIsLeftAsItIs() {
        accounts.insert(new AccountRepository.NewAccount(teacher.id(), teacher.username(), teacher.email(),
                "Справжній викладач", Set.of("TEACHER"), passwordEncoder.encode("Real-Password-2026"), false),
                Instant.now(), "test");

        seed.apply(PASSWORD);
        seed.apply("");

        Account real = accounts.findById(teacher.id()).orElseThrow();
        assertThat(real.enabled()).isTrue();
        assertThat(real.displayName()).isEqualTo("Справжній викладач");
        assertThat(passwordEncoder.matches("Real-Password-2026", real.passwordHash())).isTrue();
    }

    @Test
    void aWeakPasswordStopsTheStart() {
        assertThatThrownBy(() -> seed.apply("short"))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("DEMO_TEACHER_PASSWORD");
        assertThat(accounts.findById(teacher.id())).isEmpty();
        assertThatThrownBy(() -> seed.apply("demopass2026"))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("missing-symbol");
        assertThat(accounts.findById(teacher.id())).isEmpty();
    }

    @Test
    void aPasswordTheDemoAccountAlreadyHasStillWorksAfterTheRulesGotStricter() {
        // прод: демо-пароль із gen-secrets старого формату (без цифри) уже стоїть у демо-акаунта
        String old = "abcd-efgh-ijkl";
        assertThat(policy.check(old, teacher.username(), teacher.email())).isPresent();
        accounts.insert(new AccountRepository.NewAccount(teacher.id(), teacher.username(), teacher.email(),
                teacher.displayName(), Set.of("TEACHER"), passwordEncoder.encode(old), true), Instant.now(), "test");
        accounts.disable(teacher.id(), "DEMO_OFF", Instant.now(), "test");

        seed.apply(old);

        Account on = accounts.findById(teacher.id()).orElseThrow();
        assertThat(on.enabled()).isTrue();
        assertThat(passwordEncoder.matches(old, on.passwordHash())).isTrue();

        // а новий слабкий пароль уже не ставиться, і старий лишається
        assertThatThrownBy(() -> seed.apply("abcd-efgh-mnop"))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("missing-digit");
        assertThat(passwordEncoder.matches(old, accounts.findById(teacher.id()).orElseThrow().passwordHash()))
                .isTrue();
    }
}
