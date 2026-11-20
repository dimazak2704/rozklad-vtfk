package ua.vtc.rozklad.auth.seed;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.BDDMockito.given;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.boot.DefaultApplicationArguments;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.SimpleTransactionStatus;
import org.springframework.transaction.support.TransactionTemplate;
import ua.vtc.rozklad.auth.account.AccountRepository;
import ua.vtc.rozklad.auth.config.AuthServerProperties;
import ua.vtc.rozklad.auth.config.AuthServerProperties.DemoAccount;
import ua.vtc.rozklad.auth.support.PropertiesFixture;

/**
 * The local stand's demo seed with the diploma's student accounts: created with the STUDENT role and their demo
 * password (DEC-07: only here), never on an https issuer.
 */
class DemoSeedTest {

    private static final DemoAccount STUDENT = new DemoAccount(
            UUID.fromString("a0000000-0000-4000-8000-000000000101"), "student1", "student1@demo.rozklad.local",
            "Демо-студент 1", "STUDENT", "demo-only-password");
    private static final DemoAccount UNKNOWN_ROLE = new DemoAccount(
            UUID.fromString("a0000000-0000-4000-8000-000000000199"), "parent1", null, "Батьки", "PARENT",
            "demo-only-password");

    private final AccountRepository accounts = mock(AccountRepository.class);
    private final PasswordEncoder encoder = mock(PasswordEncoder.class);

    @Test
    void aDemoStudentIsCreatedWithTheStudentRoleAndItsPassword() {
        given(accounts.findById(any())).willReturn(Optional.empty());
        given(accounts.findByUsername(anyString())).willReturn(Optional.empty());
        given(accounts.findByEmail(anyString())).willReturn(Optional.empty());
        given(encoder.encode("demo-only-password")).willReturn("{bcrypt}demo");

        seed(PropertiesFixture.builder().demoSeed(true).demoAccounts(List.of(STUDENT, UNKNOWN_ROLE)).build());

        ArgumentCaptor<AccountRepository.NewAccount> inserted = ArgumentCaptor.forClass(AccountRepository.NewAccount.class);
        verify(accounts).insert(inserted.capture(), any(), any());
        assertThat(inserted.getValue()).isEqualTo(new AccountRepository.NewAccount(STUDENT.id(), "student1",
                "student1@demo.rozklad.local", "Демо-студент 1", Set.of("STUDENT"), "{bcrypt}demo", false));
    }

    @Test
    void anExistingDemoStudentIsNotTouched() {
        given(accounts.findById(STUDENT.id())).willReturn(Optional.of(new ua.vtc.rozklad.auth.account.Account(
                STUDENT.id(), "student1", null, "Змінене ім'я", null, true, null, false, Set.of("STUDENT"), null)));

        seed(PropertiesFixture.builder().demoSeed(true).demoAccounts(List.of(STUDENT)).build());

        verify(accounts, never()).insert(any(), any(), any());
    }

    @Test
    void anHttpsIssuerNeverSeedsStudents() {
        AuthServerProperties prod = PropertiesFixture.prod().demoSeed(true).demoAccounts(List.of(STUDENT)).build();

        seed(prod);

        // ProdGuard зупиняє такий запуск ще раніше (ProdGuardTest); тут — друга лінія
        verifyNoInteractions(accounts);
    }

    @Test
    void theSwitchOffSeedsNothing() {
        seed(PropertiesFixture.builder().demoSeed(false).demoAccounts(List.of(STUDENT)).build());

        verifyNoInteractions(accounts);
    }

    private void seed(AuthServerProperties properties) {
        PlatformTransactionManager transactions = mock(PlatformTransactionManager.class);
        given(transactions.getTransaction(any())).willReturn(new SimpleTransactionStatus());
        new DemoSeed(properties, accounts, encoder, new TransactionTemplate(transactions),
                Clock.fixed(Instant.parse("2026-11-20T08:00:00Z"), ZoneOffset.UTC))
                .run(new DefaultApplicationArguments());
    }
}
