package ua.vtc.rozklad.auth.seed;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.net.http.HttpResponse;
import java.time.Clock;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.transaction.support.TransactionTemplate;
import ua.vtc.rozklad.auth.account.AccountRepository;
import ua.vtc.rozklad.auth.account.PasswordPolicy;
import ua.vtc.rozklad.auth.config.AuthServerProperties.Bootstrap;
import ua.vtc.rozklad.auth.support.AuthIntegrationTest;
import ua.vtc.rozklad.auth.support.Browser;
import ua.vtc.rozklad.auth.support.Browsers;
import ua.vtc.rozklad.auth.support.OidcClient;
import ua.vtc.rozklad.auth.support.PropertiesFixture;
import ua.vtc.rozklad.auth.support.TestAccounts;

/**
 * The break-glass repair of an existing account (DESIGN §4.10) also ends the sign-ins of the old password; the
 * password policy applies only when the bootstrap password is actually set.
 */
@AuthIntegrationTest
class BootstrapAdminIT {

    private static final String NEW_PASSWORD = "Break-Glass-Repair-2026";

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

    @Autowired
    private Browsers browsers;

    @Autowired
    private TestAccounts testAccounts;

    @Test
    void forcedRepairOfAnExistingAccountEndsItsSessionsAndAuthorizations() {
        TestAccounts.Created teacher = testAccounts.teacher();
        Browser stolen = browsers.open();
        OidcClient.signIn(stolen, teacher.username(), TestAccounts.PASSWORD);
        assertThat(signIns(teacher)).isEqualTo(2);
        BootstrapAdmin repair = new BootstrapAdmin(PropertiesFixture.builder()
                .bootstrap(new Bootstrap(teacher.username(), null, NEW_PASSWORD, true)).build(), accounts, policy,
                passwordEncoder, transactions, Clock.systemUTC());

        transactions.executeWithoutResult(status -> repair.apply());

        assertThat(signIns(teacher)).isZero();
        HttpResponse<String> silent = stolen.get(OidcClient.authorizeUrl(OidcClient.verifier(), "r1", "prompt=none"),
                "Accept", "text/html");
        assertThat(Browser.location(silent)).contains("error=login_required");
        assertThat(OidcClient.signIn(browsers.open(), teacher.username(), NEW_PASSWORD).accessClaims().path("roles")
                .toString()).contains("ADMIN");
    }

    /** DEC-15: a forced repair never turns a student account into an admin; it stops with a clear message. */
    @Test
    void aStudentAccountIsNeverRepairedAsAnAdmin() {
        TestAccounts.Created student = testAccounts.create("STUDENT");
        BootstrapAdmin repair = new BootstrapAdmin(PropertiesFixture.builder()
                .bootstrap(new Bootstrap(student.username(), null, NEW_PASSWORD, true)).build(), accounts, policy,
                passwordEncoder, transactions, Clock.systemUTC());

        assertThatThrownBy(() -> transactions.executeWithoutResult(status -> repair.apply()))
                .isInstanceOf(IllegalStateException.class).hasMessageContaining("student account");

        assertThat(accounts.findById(student.id()).orElseThrow().roles()).containsExactly("STUDENT");
        assertThat(OidcClient.signIn(browsers.open(), student.username(), TestAccounts.PASSWORD).accessToken())
                .isNotBlank();
    }

    @Test
    void aWeakEnvPasswordIsIgnoredWhileAnAdminExistsAndNothingIsForced() {
        // прод: адміністратор уже є, а в .env лишився старий пароль без символу — auth мусить стартувати
        TestAccounts.Created admin = testAccounts.admin();
        String weak = "oldbootstrappassword";
        assertThat(policy.check(weak, admin.username(), null)).isPresent();
        BootstrapAdmin bootstrap = new BootstrapAdmin(PropertiesFixture.builder()
                .bootstrap(new Bootstrap(admin.username(), null, weak, false)).build(), accounts, policy,
                passwordEncoder, transactions, Clock.systemUTC());

        bootstrap.run(null);

        String hash = accounts.findById(admin.id()).orElseThrow().passwordHash();
        assertThat(passwordEncoder.matches(TestAccounts.PASSWORD, hash)).isTrue();
        assertThat(passwordEncoder.matches(weak, hash)).isFalse();
        // і збережений пароль далі працює для входу
        assertThat(OidcClient.signIn(browsers.open(), admin.username(), TestAccounts.PASSWORD).accessClaims()
                .path("roles").toString()).contains("ADMIN");
    }

    @Test
    void aWeakPasswordIsRefusedWhenItWouldBeSet() {
        TestAccounts.Created teacher = testAccounts.teacher();
        BootstrapAdmin repair = new BootstrapAdmin(PropertiesFixture.builder()
                .bootstrap(new Bootstrap(teacher.username(), null, "NoSymbol2026", true)).build(), accounts, policy,
                passwordEncoder, transactions, Clock.systemUTC());

        assertThatThrownBy(() -> repair.run(null))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("missing-symbol");
        assertThat(passwordEncoder.matches(TestAccounts.PASSWORD,
                accounts.findById(teacher.id()).orElseThrow().passwordHash())).isTrue();
        assertThat(accounts.findById(teacher.id()).orElseThrow().roles()).doesNotContain("ADMIN");
    }

    private long signIns(TestAccounts.Created account) {
        String principal = account.id().toString();
        return jdbc.sql("SELECT count(*) FROM spring_session WHERE principal_name = ?").param(principal)
                .query(Long.class).single()
                + jdbc.sql("SELECT count(*) FROM oauth2_authorization WHERE principal_name = ?").param(principal)
                        .query(Long.class).single();
    }
}
