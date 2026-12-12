package ua.vtc.rozklad.auth.google.classroom;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyBoolean;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.transaction.support.TransactionCallback;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.util.UriComponentsBuilder;
import ua.vtc.rozklad.auth.account.Account;
import ua.vtc.rozklad.auth.account.AccountRepository;
import ua.vtc.rozklad.auth.config.AuthServerProperties;
import ua.vtc.rozklad.auth.config.GoogleProperties;
import ua.vtc.rozklad.auth.google.GoogleSignIn;
import ua.vtc.rozklad.auth.support.PropertiesFixture;

/** The decisions of {@link ClassroomGrants} with Google, the store and the accounts stubbed. */
class ClassroomGrantsTest {

    private static final String DOMAIN = "college.example.ua";
    private static final String BOTH = "openid email " + ClassroomGrants.SCOPE_COURSES + " "
            + ClassroomGrants.SCOPE_ROSTERS;
    private static final Instant NOW = Instant.parse("2026-12-12T10:00:00Z");

    private final UUID accountId = UUID.randomUUID();
    private final GoogleOAuthClient oauth = mock(GoogleOAuthClient.class);
    private final ConsentIdTokens idTokens = mock(ConsentIdTokens.class);
    private final ClassroomGrantStore store = mock(ClassroomGrantStore.class);
    private final AccountRepository accounts = mock(AccountRepository.class);
    private final TransactionTemplate transactions = mock(TransactionTemplate.class);
    private final GrantCipher cipher = new GrantCipher(null, null, false);
    private ClassroomGrants grants;

    @BeforeEach
    void setUp() {
        AuthServerProperties server = PropertiesFixture.dev();
        GoogleProperties googleProperties = new GoogleProperties("client-id", "secret", DOMAIN, false, true,
                "http://127.0.0.1:1/google", "http://127.0.0.1:1/google/authorize", "http://127.0.0.1:1/google/token",
                "http://127.0.0.1:1/google/jwks", null);
        GoogleSignIn google = new GoogleSignIn(googleProperties, server);
        ClassroomGrantProperties properties = new ClassroomGrantProperties(null, null, null, Duration.ofMinutes(10),
                Duration.ofSeconds(5));
        when(transactions.execute(any())).thenAnswer(invocation ->
                invocation.<TransactionCallback<?>>getArgument(0).doInTransaction(null));
        grants = new ClassroomGrants(google, properties, cipher, store, accounts, transactions,
                Clock.fixed(NOW, ZoneOffset.UTC), server, oauth, idTokens);
        teacher(true);
    }

    @Test
    void theConsentAsksForOfflineIncrementalClassroomScopesWithPkceHdAndHint() {
        ClassroomGrants.Started started = grants.start(accountId, "http://localhost:5180/me/profile?tab=security");

        Map<String, String> query = new java.util.HashMap<>();
        UriComponentsBuilder.fromUriString(started.authorizationUrl()).build().getQueryParams().toSingleValueMap()
                .forEach((key, value) -> query.put(key, java.net.URLDecoder.decode(value,
                        java.nio.charset.StandardCharsets.UTF_8)));
        assertThat(started.authorizationUrl()).startsWith("http://127.0.0.1:1/google/authorize?");
        assertThat(query).containsEntry("response_type", "code").containsEntry("client_id", "client-id")
                .containsEntry("access_type", "offline").containsEntry("include_granted_scopes", "true")
                .doesNotContainKey("prompt").containsEntry("code_challenge_method", "S256")
                .containsEntry("hd", DOMAIN).containsEntry("login_hint", "teacher@" + DOMAIN)
                .containsEntry("redirect_uri", "http://localhost:8088/auth/google/classroom/callback");
        assertThat(query.get("scope")).contains("classroom.courses").contains("classroom.rosters").contains("openid");
        assertThat(query.get("state")).isEqualTo(started.pending().state());
        assertThat(query.get("code_challenge")).isEqualTo(ClassroomGrants.challenge(started.pending().verifier()));
        assertThat(started.pending().returnTo()).isEqualTo("http://localhost:5180/me/profile?tab=security");
        assertThat(started.pending().accountId()).isEqualTo(accountId);
    }

    @Test
    void realGoogleIsAskedForConsentAgainSoItIssuesARefreshToken() {
        AuthServerProperties server = PropertiesFixture.dev();
        GoogleSignIn realGoogle = new GoogleSignIn(new GoogleProperties("client-id", "secret", DOMAIN, false, false,
                null, null, null, null, null), server);
        ClassroomGrants real = new ClassroomGrants(realGoogle, new ClassroomGrantProperties(null, null, null,
                Duration.ofMinutes(10), Duration.ofSeconds(5)), cipher, store, accounts, transactions,
                Clock.fixed(NOW, ZoneOffset.UTC), server, oauth, idTokens);

        String url = real.start(accountId, null).authorizationUrl();

        assertThat(url).startsWith("https://accounts.google.com/o/oauth2/v2/auth?").contains("prompt=consent")
                .contains("access_type=offline");
        assertThat(real.status(accountId).demo()).isFalse();
    }

    @Test
    void aForeignReturnAddressFallsBackToTheProfile() {
        assertThat(grants.start(accountId, "https://evil.example/steal").pending().returnTo())
                .isEqualTo("http://localhost:8088/me/profile");
        assertThat(grants.validReturn("http://localhost:8088@evil.example/")).isEmpty();
        assertThat(grants.validReturn("javascript:alert(1)")).isEmpty();
        assertThat(grants.validReturn("http://localhost:5180/a\\b")).isEmpty();
        assertThat(grants.validReturn("/me/profile")).isEmpty();
        assertThat(grants.validReturn("http://LOCALHOST:5181/x")).contains("http://LOCALHOST:5181/x");
    }

    @Test
    void onlyAnActiveTeacherOrAdminStartsAConsent() {
        teacher(false);

        assertThatThrownBy(() -> grants.start(accountId, null)).isInstanceOfSatisfying(ClassroomGrantRefusal.class,
                refused -> assertThat(refused.problem()).isEqualTo(ClassroomGrantRefusal.Problem.STAFF_ONLY));
    }

    @Test
    void aWorkspaceConsentWithBothScopesIsSealedAndStored() {
        PendingConsent pending = pending(NOW);
        tokens("1//fresh", BOTH);
        identity("sub-1", DOMAIN);

        String back = grants.complete(pending, "code", null);

        assertThat(back).isEqualTo("http://localhost:5180/me/profile?classroom=connected");
        verify(oauth).exchangeCode("code", pending.verifier(), "http://localhost:8088/auth/google/classroom/callback");
        verify(store).upsert(eq(accountId), eq(new ClassroomGrantStore.GoogleIdentity("sub-1", "teacher@" + DOMAIN,
                DOMAIN)), eq(String.join(" ", ClassroomGrants.scopes(BOTH))), any(), eq(NOW));
        verify(oauth, never()).revoke(anyString(), anyBoolean());
    }

    @Test
    void aPersonalGoogleAccountIsRefusedWithTheWorkspaceHintAndItsTokensRevoked() {
        tokens("1//consumer", BOTH);
        identity("sub-gmail", null);

        assertThat(grants.complete(pending(NOW), "code", null)).endsWith("?classroom=consumer");
        verify(store, never()).upsert(any(), any(), any(), any(), any());
        verify(oauth).revoke("1//consumer", true);
    }

    @Test
    void anotherWorkspaceDomainIsRefused() {
        tokens("1//other", BOTH);
        identity("sub-2", "other.example.ua");

        assertThat(grants.complete(pending(NOW), "code", null)).endsWith("?classroom=domain");
        verify(store, never()).upsert(any(), any(), any(), any(), any());
    }

    @Test
    void untickedClassroomScopesAreRefusedButAWorkingGrantOfTheSameGoogleAccountIsNotRevoked() {
        tokens("1//partial", "openid email " + ClassroomGrants.SCOPE_COURSES);
        identity("sub-1", DOMAIN);
        when(store.find(accountId)).thenReturn(Optional.of(stored("sub-1", null, 0)));

        assertThat(grants.complete(pending(NOW), "code", null)).endsWith("?classroom=scopes");
        verify(oauth, never()).revoke(anyString(), anyBoolean());
    }

    @Test
    void deniedExpiredAndBrokenConsentsEndWithoutStoring() {
        assertThat(grants.complete(pending(NOW), null, "access_denied")).endsWith("?classroom=denied");
        assertThat(grants.complete(pending(NOW), null, "server_error")).endsWith("?classroom=failed");
        assertThat(grants.complete(pending(NOW.minus(Duration.ofMinutes(11))), "code", null))
                .endsWith("?classroom=expired");
        assertThat(grants.expired()).isEqualTo("http://localhost:8088/me/profile?classroom=expired");

        when(oauth.exchangeCode(any(), any(), any()))
                .thenThrow(new GoogleCallException(GoogleCallException.Kind.UNAVAILABLE, "down"));
        assertThat(grants.complete(pending(NOW), "code", null)).endsWith("?classroom=unavailable");
        verify(store, never()).upsert(any(), any(), any(), any(), any());
    }

    @Test
    void aForgedIdTokenIsRefusedAndTheTokensRevoked() {
        tokens("1//forged", BOTH);
        when(idTokens.verify(any(), any()))
                .thenThrow(new GoogleCallException(GoogleCallException.Kind.REJECTED, "ID token nonce mismatch"));

        assertThat(grants.complete(pending(NOW), "code", null)).endsWith("?classroom=failed");
        verify(oauth).revoke("1//forged", true);
    }

    @Test
    void aConsentWithoutARefreshTokenFails() {
        when(oauth.exchangeCode(any(), any(), any()))
                .thenReturn(new GoogleOAuthClient.TokenResponse("ya29.only", null, 3600, BOTH, "id-token"));
        identity("sub-1", DOMAIN);

        assertThat(grants.complete(pending(NOW), "code", null)).endsWith("?classroom=failed");
        verify(oauth).revoke("ya29.only", false);
    }

    @Test
    void reconnectingWithAnotherGoogleAccountRevokesTheOldGrantButNotTheSameAccount() {
        tokens("1//new", BOTH);
        identity("sub-new", DOMAIN);
        when(store.lock(accountId)).thenReturn(Optional.of(stored("sub-old", null, 3)));

        grants.complete(pending(NOW), "code", null);

        verify(oauth).revoke("1//old", true);

        when(store.lock(accountId)).thenReturn(Optional.of(stored("sub-new", null, 4)));
        grants.complete(pending(NOW), "code", null);
        verify(oauth, times(1)).revoke(anyString(), anyBoolean());
    }

    @Test
    void noGrantAnswersNotConnected() {
        assertRefused(ClassroomGrantRefusal.Problem.NOT_CONNECTED);
    }

    @Test
    void aBrokenGrantAsksToReconnectWithoutCallingGoogle() {
        when(store.find(accountId)).thenReturn(Optional.of(stored("sub-1", NOW, 1)));

        assertRefused(ClassroomGrantRefusal.Problem.RECONNECT);
        verify(oauth, never()).refresh(any());
    }

    @Test
    void anAccessTokenIsRefreshedOnceAndThenServedFromTheCache() {
        when(store.find(accountId)).thenReturn(Optional.of(stored("sub-1", null, 2)));
        when(oauth.refresh("1//old")).thenReturn(new GoogleOAuthClient.TokenResponse("ya29.t", null, 3599, BOTH, null));

        ClassroomGrants.AccessToken first = grants.accessToken(accountId);
        ClassroomGrants.AccessToken second = grants.accessToken(accountId);

        assertThat(first.accessToken()).isEqualTo("ya29.t");
        assertThat(first.expiresAt()).isEqualTo(NOW.plusSeconds(3599));
        assertThat(first.toString()).doesNotContain("ya29.t");
        assertThat(second).isEqualTo(first);
        verify(oauth, times(1)).refresh(any());
    }

    @Test
    void invalidGrantMarksTheGrantBrokenAndAsksToReconnect() {
        when(store.find(accountId)).thenReturn(Optional.of(stored("sub-1", null, 5)));
        when(oauth.refresh(any())).thenThrow(new GoogleCallException(GoogleCallException.Kind.INVALID_GRANT, "x"));

        assertRefused(ClassroomGrantRefusal.Problem.RECONNECT);
        verify(store).markBroken(accountId, 5, NOW);
    }

    @Test
    void withdrawnScopesAtGoogleAlsoAskToReconnect() {
        when(store.find(accountId)).thenReturn(Optional.of(stored("sub-1", null, 5)));
        when(oauth.refresh(any())).thenReturn(new GoogleOAuthClient.TokenResponse("ya29.t", null, 3599,
                "openid email", null));

        assertRefused(ClassroomGrantRefusal.Problem.RECONNECT);
        verify(store).markBroken(accountId, 5, NOW);
    }

    @Test
    void googleDownOrRejectingMapsToItsOwnProblemWithoutBreakingTheGrant() {
        when(store.find(accountId)).thenReturn(Optional.of(stored("sub-1", null, 5)));
        when(oauth.refresh(any())).thenThrow(new GoogleCallException(GoogleCallException.Kind.UNAVAILABLE, "x"))
                .thenThrow(new GoogleCallException(GoogleCallException.Kind.REJECTED, "x"));

        assertRefused(ClassroomGrantRefusal.Problem.GOOGLE_UNAVAILABLE);
        assertRefused(ClassroomGrantRefusal.Problem.GOOGLE_REJECTED);
        verify(store, never()).markBroken(any(), anyLong(), any());
    }

    @Test
    void anAccountThatIsNoLongerStaffLosesItsGrant() {
        teacher(false);
        when(store.find(accountId)).thenReturn(Optional.of(stored("sub-1", null, 1)));
        when(store.lock(accountId)).thenReturn(Optional.of(stored("sub-1", null, 1)));

        assertRefused(ClassroomGrantRefusal.Problem.NOT_CONNECTED);
        verify(store).delete(accountId);
        verify(oauth).revoke("1//old", true);
    }

    @Test
    void disconnectDeletesAndRevokesAndReportsWhenGoogleWasUnreachable() {
        when(store.lock(accountId)).thenReturn(Optional.of(stored("sub-1", null, 1)));
        org.mockito.Mockito.doThrow(new GoogleCallException(GoogleCallException.Kind.UNAVAILABLE, "down"))
                .when(oauth).revoke(any(), anyBoolean());

        assertThat(grants.disconnect(accountId).revokedAtGoogle()).isFalse();
        verify(store).delete(accountId);

        when(store.lock(accountId)).thenReturn(Optional.empty());
        assertThat(grants.disconnect(accountId).revokedAtGoogle()).isTrue();
    }

    @Test
    void statusShowsTheStateOfTheGrant() {
        assertThat(grants.status(accountId).state()).isEqualTo(ClassroomGrants.State.NOT_CONNECTED);
        when(store.find(accountId)).thenReturn(Optional.of(stored("sub-1", null, 1)));
        ClassroomGrants.Status connected = grants.status(accountId);
        assertThat(connected.state()).isEqualTo(ClassroomGrants.State.CONNECTED);
        assertThat(connected.googleEmail()).isEqualTo("teacher@" + DOMAIN);
        assertThat(connected.demo()).isTrue();
        when(store.find(accountId)).thenReturn(Optional.of(stored("sub-1", NOW, 2)));
        assertThat(grants.status(accountId).state()).isEqualTo(ClassroomGrants.State.RECONNECT);
    }

    private void assertRefused(ClassroomGrantRefusal.Problem problem) {
        assertThatThrownBy(() -> grants.accessToken(accountId)).isInstanceOfSatisfying(ClassroomGrantRefusal.class,
                refused -> assertThat(refused.problem()).isEqualTo(problem));
    }

    private void teacher(boolean active) {
        Account account = new Account(accountId, "teacher", "teacher@" + DOMAIN, "Тест Викладач", null, active,
                null, false, Set.of("TEACHER"), null);
        when(accounts.findById(accountId)).thenReturn(Optional.of(account));
    }

    private PendingConsent pending(Instant startedAt) {
        return new PendingConsent("state", "nonce", "verifier", accountId, "http://localhost:5180/me/profile",
                startedAt);
    }

    private void tokens(String refresh, String scope) {
        when(oauth.exchangeCode(any(), any(), any()))
                .thenReturn(new GoogleOAuthClient.TokenResponse("ya29.x", refresh, 3600, scope, "id-token"));
    }

    private void identity(String subject, String hd) {
        when(idTokens.verify("id-token", "nonce"))
                .thenReturn(new ConsentIdTokens.Identity(subject, "teacher@" + DOMAIN, true, hd));
    }

    private ClassroomGrantStore.StoredGrant stored(String subject, Instant brokenAt, long version) {
        GrantCipher.Sealed sealed = cipher.seal(accountId, "1//old");
        return new ClassroomGrantStore.StoredGrant(accountId,
                new ClassroomGrantStore.GoogleIdentity(subject, "teacher@" + DOMAIN, DOMAIN), BOTH, sealed.keyId(),
                sealed.value(), brokenAt, NOW.minus(Duration.ofDays(1)), NOW.minus(Duration.ofDays(1)), version);
    }
}
