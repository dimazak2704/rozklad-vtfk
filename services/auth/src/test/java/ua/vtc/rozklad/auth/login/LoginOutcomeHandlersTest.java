package ua.vtc.rozklad.auth.login;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.Optional;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.security.authentication.BadCredentialsException;
import ua.vtc.rozklad.auth.account.AccountRepository;
import ua.vtc.rozklad.auth.session.SignInSessions;
import ua.vtc.rozklad.auth.support.PropertiesFixture;

/** A refusal of a busy server is not a failure of the identifier; a wrong password is. */
class LoginOutcomeHandlersTest {

    private static final Instant NOW = Instant.parse("2026-12-04T08:00:00Z");

    private final AccountRepository accounts = mock(AccountRepository.class);
    private final LoginAttempts attempts = mock(LoginAttempts.class);
    private final LoginOutcomeHandlers handlers = new LoginOutcomeHandlers(accounts, attempts,
            mock(LoginDevices.class), Clock.fixed(NOW, ZoneOffset.UTC), PropertiesFixture.dev(), mock(SignInSessions.class));

    @Test
    void aBusyPasswordCheckIsThrottledAndNotCountedAsAFailure() throws Exception {
        MockHttpServletResponse response = new MockHttpServletResponse();

        handlers.failureHandler().onAuthenticationFailure(request(), response, new PasswordCheckBusyException());

        assertThat(response.getRedirectedUrl()).isEqualTo("/login?error=throttled");
        verifyNoInteractions(attempts);
    }

    @Test
    void aWrongPasswordIsJournalledWithTheBrowserOfASharedNetwork() throws Exception {
        when(accounts.findByIdentifier("krentsin")).thenReturn(Optional.empty());
        MockHttpServletRequest request = request();
        byte[] browser = LoginAttempts.sha256("browser:s1");
        request.setAttribute(LoginThrottleFilter.BROWSER, browser);
        MockHttpServletResponse response = new MockHttpServletResponse();

        handlers.failureHandler().onAuthenticationFailure(request, response, new BadCredentialsException("no"));

        assertThat(response.getRedirectedUrl()).isEqualTo("/login?error");
        verify(attempts).record(eq(LoginAttempts.Method.PASSWORD), any(), any(), any(), any(), eq(browser),
                eq(LoginAttempts.Outcome.BAD_CREDENTIALS), eq(NOW));
    }

    private static MockHttpServletRequest request() {
        MockHttpServletRequest request = new MockHttpServletRequest("POST", "/login");
        request.setRemoteAddr("198.51.100.7");
        request.addParameter("username", "krentsin");
        return request;
    }
}
