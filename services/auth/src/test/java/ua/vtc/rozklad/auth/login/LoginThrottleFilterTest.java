package ua.vtc.rozklad.auth.login;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.AdditionalMatchers.aryEq;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.argThat;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import jakarta.servlet.FilterChain;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.Arrays;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.mock.web.MockHttpSession;
import ua.vtc.rozklad.auth.account.Account;
import ua.vtc.rozklad.auth.account.AccountRepository;
import ua.vtc.rozklad.auth.config.AuthServerProperties;
import ua.vtc.rozklad.auth.support.PropertiesFixture;

/**
 * What {@link LoginThrottleFilter} lets through to the password check when the lockout rules allow the attempt:
 * only an identifier that some account could have. The rest fail at once, without BCrypt.
 */
class LoginThrottleFilterTest {

    private static final Instant NOW = Instant.parse("2026-11-20T08:00:00Z");

    private final LoginAttempts attempts = mock(LoginAttempts.class);
    private final LoginDevices devices = mock(LoginDevices.class);
    private final FilterChain chain = mock(FilterChain.class);
    private final AccountRepository accounts = mock(AccountRepository.class);
    private final LoginThrottleFilter filter = new LoginThrottleFilter(attempts, devices, accounts,
            PropertiesFixture.dev().lockout(), Clock.fixed(NOW, ZoneOffset.UTC));

    @BeforeEach
    void nothingIsLocked() {
        when(devices.trusted(any(), any(), any())).thenReturn(Optional.empty());
        when(attempts.stats(any(LoginAttempts.Key.class), any(), any()))
                .thenReturn(new LockoutPolicy.Stats(0, null, 0, 0, false));
        when(accounts.findByIdentifier(any())).thenReturn(Optional.empty());
    }

    @ParameterizedTest
    @ValueSource(strings = {"kren\u0001tsin", "kren\u0000tsin", "kren\u001btsin", "kren\u007ftsin", "kren\u0085tsin"})
    void anIdentifierWithAControlCharacterInsideNeverReachesThePasswordCheck(String username) throws Exception {
        MockHttpServletResponse response = post(username);

        verify(chain, never()).doFilter(any(), any());
        assertThat(response.getRedirectedUrl()).isEqualTo("/login?error");
        verify(attempts).record(eq(LoginAttempts.Method.PASSWORD), aryEq(LoginAttempts.hash(username)), isNull(),
                any(), isNull(), isNull(), eq(LoginAttempts.Outcome.BAD_CREDENTIALS), eq(NOW));
        // логін, якого не може бути, не шукається в базі
        verify(accounts, never()).findByIdentifier(any());
    }

    @Test
    void anIdentifierLongerThanAnyAccountsNeverReachesThePasswordCheck() throws Exception {
        MockHttpServletResponse response = post("a".repeat(250) + "@x.ua");

        verify(chain, never()).doFilter(any(), any());
        assertThat(response.getRedirectedUrl()).isEqualTo("/login?error");
    }

    @Test
    void aBlankIdentifierNeverReachesThePasswordCheck() throws Exception {
        assertThat(post("  ").getRedirectedUrl()).isEqualTo("/login?error");
        verify(chain, never()).doFilter(any(), any());
    }

    @Test
    void controlCharactersAtTheEdgesAreTrimmedLikeTheFormLoginDoes() throws Exception {
        MockHttpServletRequest request = request("\u0001Krentsin\u001b");
        MockHttpServletResponse response = new MockHttpServletResponse();

        filter.doFilter(request, response, chain);

        verify(chain).doFilter(request, response);
        verify(attempts).stats(argThat(key -> Arrays.equals(key.identifier(), LoginAttempts.hash("krentsin"))), any(),
                any());
    }

    @Test
    void usernamesAndEmailsGoOnToThePasswordCheck() throws Exception {
        for (String username : new String[] {"krentsin", "teacher@vtc.vn.ua", "a".repeat(244) + "@vtc.vn.ua"}) {
            MockHttpServletRequest request = request(username);
            MockHttpServletResponse response = new MockHttpServletResponse();

            filter.doFilter(request, response, chain);

            verify(chain).doFilter(request, response);
        }
    }

    @Test
    void anIdentifierOfAnAccountIsCountedForTheAccountAndItsGate() throws Exception {
        UUID id = UUID.fromString("0190f0a0-0000-7000-8000-0000000000aa");
        Account account = mock(Account.class);
        when(account.id()).thenReturn(id);
        when(accounts.findByIdentifier("teacher@vtc.vn.ua")).thenReturn(Optional.of(account));
        // багато невдач з усіх мереж: ворота акаунта, а не набраного логіна
        when(attempts.stats(any(LoginAttempts.Key.class), any(), any()))
                .thenReturn(new LockoutPolicy.Stats(0, null, 50, 0, false));
        when(attempts.passGate(any(), any(), any())).thenReturn(false);

        MockHttpServletResponse response = post("Teacher@vtc.vn.ua");

        assertThat(response.getRedirectedUrl()).isEqualTo("/login?error=throttled");
        verify(attempts).stats(argThat(key -> id.equals(key.account())), any(), any());
        verify(attempts).passGate(aryEq(LoginAttempts.gateKey(LoginAttempts.hash("teacher@vtc.vn.ua"), id)), eq(NOW),
                any());
        verify(attempts).recordRefusal(any(), any(), eq(LoginAttempts.Outcome.THROTTLED), eq(NOW));
        verify(chain, never()).doFilter(any(), any());
    }

    @Test
    void theGateKeyOfAnAccountDiffersFromItsIdentifiersAndUnknownIdentifiersKeepTheirOwn() {
        byte[] hash = LoginAttempts.hash("krentsin");
        UUID id = UUID.randomUUID();

        assertThat(LoginAttempts.gateKey(hash, null)).isEqualTo(hash);
        assertThat(LoginAttempts.gateKey(hash, id)).isNotEqualTo(hash)
                .isEqualTo(LoginAttempts.gateKey(LoginAttempts.hash("krentsin@vtc.vn.ua"), id));
    }

    @Test
    void onASharedNetworkTheKeyNamesTheBrowserSession() throws Exception {
        var shared = new LoginThrottleFilter(attempts, devices, accounts, lockoutWithSharedNetwork("198.51.100.0/24"),
                Clock.fixed(NOW, ZoneOffset.UTC));
        MockHttpServletRequest request = request("krentsin");
        request.setSession(new MockHttpSession(null, "session-1"));

        shared.doFilter(request, new MockHttpServletResponse(), chain);

        verify(attempts).stats(argThat(key -> key.sharedNetwork()
                && Arrays.equals(key.browser(), LoginAttempts.sha256("browser:session-1"))), any(), any());
        assertThat(LoginThrottleFilter.browserOf(request)).isEqualTo(LoginAttempts.sha256("browser:session-1"));
    }

    @Test
    void elsewhereTheKeyIsTheNetworkAsBefore() throws Exception {
        var shared = new LoginThrottleFilter(attempts, devices, accounts, lockoutWithSharedNetwork("10.0.0.0/8"),
                Clock.fixed(NOW, ZoneOffset.UTC));
        MockHttpServletRequest request = request("krentsin");
        request.setSession(new MockHttpSession(null, "session-1"));

        shared.doFilter(request, new MockHttpServletResponse(), chain);

        verify(attempts).stats(argThat(key -> !key.sharedNetwork() && key.browser() == null
                && "198.51.100.0/24".equals(key.prefix())), any(), any());
    }

    private static AuthServerProperties.Lockout lockoutWithSharedNetwork(String cidr) {
        var dev = PropertiesFixture.dev().lockout();
        return new AuthServerProperties.Lockout(dev.maxFailures(), dev.window(), dev.baseDelay(), dev.maxDelay(),
                dev.slowdownFailures(), dev.slowdownWindow(), dev.slowdownDelay(), dev.networkDistinctIdentifiers(),
                dev.networkWindow(), List.of(" " + cidr + " ", ""), dev.concurrentPasswordChecks());
    }

    private MockHttpServletResponse post(String username) throws Exception {
        MockHttpServletResponse response = new MockHttpServletResponse();
        filter.doFilter(request(username), response, chain);
        return response;
    }

    private static MockHttpServletRequest request(String username) {
        MockHttpServletRequest request = new MockHttpServletRequest("POST", "/login");
        request.setRemoteAddr("198.51.100.7");
        request.addParameter("username", username);
        request.addParameter("password", "anything");
        return request;
    }
}
