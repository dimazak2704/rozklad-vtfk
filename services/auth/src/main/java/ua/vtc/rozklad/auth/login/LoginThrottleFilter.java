package ua.vtc.rozklad.auth.login;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import jakarta.servlet.http.HttpSession;
import java.io.IOException;
import java.time.Clock;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpMethod;
import org.springframework.security.web.DefaultRedirectStrategy;
import org.springframework.security.web.RedirectStrategy;
import org.springframework.security.web.servlet.util.matcher.PathPatternRequestMatcher;
import org.springframework.security.web.util.matcher.IpAddressMatcher;
import org.springframework.security.web.util.matcher.RequestMatcher;
import org.springframework.web.filter.OncePerRequestFilter;
import ua.vtc.rozklad.auth.account.Account;
import ua.vtc.rozklad.auth.account.AccountRepository;
import ua.vtc.rozklad.auth.account.SignInIdentifier;
import ua.vtc.rozklad.auth.config.AuthServerProperties;

/**
 * Runs before the password check of {@code POST /login} and applies {@link LockoutPolicy}. A refused attempt
 * never reaches BCrypt; it is recorded as {@code LOCKED} or {@code THROTTLED} and sent to
 * {@code /login?error=throttled}. Behind the global gate only one attempt per gate delay goes on to the
 * password check, however many arrive in parallel. An allowed attempt whose identifier no account can have
 * (blank, longer than an e-mail, a control character inside; {@link SignInIdentifier#plausible}) fails at once
 * as {@code BAD_CREDENTIALS}, also without BCrypt. Google sign-in does not pass here, so password failures
 * never block it.
 */
public class LoginThrottleFilter extends OncePerRequestFilter {

    private static final Logger log = LoggerFactory.getLogger(LoginThrottleFilter.class);

    /** Request attribute with the browser hash of an attempt from a shared network, for the outcome handlers. */
    static final String BROWSER = LoginThrottleFilter.class.getName() + ".browser";

    private final RequestMatcher loginPost = PathPatternRequestMatcher.withDefaults().matcher(HttpMethod.POST, "/login");
    private final RedirectStrategy redirect = new DefaultRedirectStrategy();
    private final LoginAttempts attempts;
    private final LoginDevices devices;
    private final AccountRepository accounts;
    private final AuthServerProperties.Lockout config;
    private final LockoutPolicy policy;
    private final List<IpAddressMatcher> sharedNetworks;
    private final Clock clock;

    public LoginThrottleFilter(LoginAttempts attempts, LoginDevices devices, AccountRepository accounts,
            AuthServerProperties.Lockout config, Clock clock) {
        this.attempts = attempts;
        this.devices = devices;
        this.accounts = accounts;
        this.config = config;
        this.policy = new LockoutPolicy(config);
        this.sharedNetworks = config.sharedNetworks().stream().map(String::strip).filter(cidr -> !cidr.isEmpty())
                .map(IpAddressMatcher::new).toList();
        this.clock = clock;
    }

    @Override
    protected boolean shouldNotFilter(HttpServletRequest request) {
        return !loginPost.matches(request);
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
            throws ServletException, IOException {
        String normalised = SignInIdentifier.normalise(request.getParameter("username"));
        boolean plausible = SignInIdentifier.plausible(normalised);
        byte[] hash = LoginAttempts.hash(request.getParameter("username"));
        ClientAddress address = ClientAddress.of(request);
        Instant now = clock.instant();
        byte[] device = devices.trusted(request, hash, now).orElse(null);
        // логін і e-mail одного акаунта мають один бюджет спроб і одні глобальні ворота
        UUID account = plausible ? accounts.findByIdentifier(normalised).map(Account::id).orElse(null) : null;
        boolean shared = device == null && shared(address);
        byte[] browser = shared ? browser(request) : null;
        if (browser != null) {
            request.setAttribute(BROWSER, browser);
        }
        LoginAttempts.Key key = new LoginAttempts.Key(hash, account, address.prefix(), device, browser, shared);
        LockoutPolicy.Stats stats = attempts.stats(key, now, config);
        LockoutPolicy.Decision decision = policy.decide(stats, now);
        if (decision == LockoutPolicy.Decision.GATED
                && !attempts.passGate(LoginAttempts.gateKey(hash, account), now, policy.gateDelay(stats))) {
            log.warn("password sign-in refused by the global gate: many failures of one identifier from all networks");
            decision = LockoutPolicy.Decision.THROTTLED;
        }
        if (decision == LockoutPolicy.Decision.LOCKED || decision == LockoutPolicy.Decision.THROTTLED) {
            LoginAttempts.Outcome outcome = decision == LockoutPolicy.Decision.LOCKED
                    ? LoginAttempts.Outcome.LOCKED : LoginAttempts.Outcome.THROTTLED;
            attempts.recordRefusal(key, address, outcome, now);
            log.info("password sign-in refused: {} from {}", outcome, address.prefix());
            redirect.sendRedirect(request, response, "/login?error=throttled");
            return;
        }
        if (!plausible) {
            // жоден акаунт не має такого логіна: звичайна невдача, але без BCrypt
            attempts.record(LoginAttempts.Method.PASSWORD, hash, null, address, device, browser,
                    LoginAttempts.Outcome.BAD_CREDENTIALS, now);
            log.info("password sign-in failed: {} (an identifier no account can have)",
                    LoginAttempts.Outcome.BAD_CREDENTIALS);
            redirect.sendRedirect(request, response, "/login?error");
            return;
        }
        chain.doFilter(request, response);
    }

    /** What the filter put in the request for {@link LoginOutcomeHandlers}, or {@code null}. */
    static byte[] browserOf(HttpServletRequest request) {
        return request.getAttribute(BROWSER) instanceof byte[] hash ? hash : null;
    }

    private boolean shared(ClientAddress address) {
        return address.ip() != null && sharedNetworks.stream().anyMatch(network -> network.matches(address.ip()));
    }

    /**
     * The browser before sign-in: SHA-256 of its session id. The form needs the session (its CSRF token), so every
     * real browser has one; a client that drops it only gets a new key of its own, and the global gate still
     * counts every failure of the identifier.
     */
    private static byte[] browser(HttpServletRequest request) {
        HttpSession session = request.getSession(false);
        return session == null ? null : LoginAttempts.sha256("browser:" + session.getId());
    }
}
