package ua.vtc.rozklad.auth.avatar;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.boot.DefaultApplicationArguments;
import ua.vtc.rozklad.auth.account.Account;
import ua.vtc.rozklad.auth.account.AccountRepository;
import ua.vtc.rozklad.auth.config.AuthServerProperties;
import ua.vtc.rozklad.auth.support.PropertiesFixture;

/** Synthetic demo photos: local stand only, chosen accounts only, never over an existing avatar row. */
class DemoAvatarsTest {

    private static final Instant NOW = Instant.parse("2026-12-12T09:00:00Z");
    private static final UUID TEACHER = UUID.fromString("a0000000-0000-4000-8000-000000000002");
    private static final UUID STUDENT3 = UUID.fromString("a0000000-0000-4000-8000-000000000103");
    private static final UUID STUDENT1 = UUID.fromString("a0000000-0000-4000-8000-000000000101");

    private final AccountRepository accounts = mock(AccountRepository.class);
    private final AvatarStore store = mock(AvatarStore.class);

    @Test
    void theChosenDemoAccountsGetAGeneratedPhotoOnce() {
        exists(TEACHER, STUDENT3, STUDENT1);
        when(store.state(TEACHER)).thenReturn(Optional.empty());
        when(store.state(STUDENT1)).thenReturn(Optional.of(new AvatarStore.State(false, null, true, 1, NOW)));

        run(PropertiesFixture.builder().demoSeed(true).demoAccounts(demoAccounts()).build());

        verify(store).storeImage(eq(TEACHER), any(), eq(AvatarService.sha256("demo:" + TEACHER)), eq(NOW));
        verify(store, never()).storeImage(eq(STUDENT1), any(), any(), any());
        verify(store, never()).storeImage(eq(STUDENT3), any(), any(), any());
    }

    @Test
    void anHttpsIssuerOrTheSwitchOffSeedsNothing() {
        run(PropertiesFixture.prod().demoSeed(true).demoAccounts(demoAccounts()).build());
        run(PropertiesFixture.builder().demoSeed(false).demoAccounts(demoAccounts()).build());

        verifyNoInteractions(store);
    }

    @Test
    void theGeneratedPictureIsAReadableImage() {
        assertThat(AvatarImages.reencode(DemoAvatars.picture(TEACHER), 256, 4096)).isPresent();
    }

    private void exists(UUID... ids) {
        for (UUID id : ids) {
            when(accounts.findById(id)).thenReturn(Optional.of(new Account(id, "demo", null, "Демо", null, true, null,
                    true, Set.of("TEACHER"), null)));
        }
    }

    private void run(AuthServerProperties properties) {
        new DemoAvatars(properties, accounts, store,
                AvatarFetcherTest.properties(List.of(AvatarProperties.GOOGLE_HOST), true, Duration.ofSeconds(2)),
                Clock.fixed(NOW, ZoneOffset.UTC)).run(new DefaultApplicationArguments());
    }

    private static List<AuthServerProperties.DemoAccount> demoAccounts() {
        return List.of(
                new AuthServerProperties.DemoAccount(TEACHER, "krentsin", "k@rozklad.local", "К", "TEACHER", "x"),
                new AuthServerProperties.DemoAccount(STUDENT1, "student1", "s1@demo.rozklad.local", "С1", "STUDENT",
                        "x"),
                new AuthServerProperties.DemoAccount(STUDENT3, "student3", "s3@demo.rozklad.local", "С3", "STUDENT",
                        "x"));
    }
}
