package ua.vtc.rozklad.auth.google;

import java.time.Clock;
import java.time.Instant;
import java.util.List;
import java.util.Locale;
import java.util.Optional;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.oauth2.client.oidc.userinfo.OidcUserRequest;
import org.springframework.security.oauth2.client.oidc.userinfo.OidcUserService;
import org.springframework.security.oauth2.client.userinfo.OAuth2UserService;
import org.springframework.security.oauth2.core.OAuth2AuthenticationException;
import org.springframework.security.oauth2.core.OAuth2Error;
import org.springframework.security.oauth2.core.oidc.user.OidcUser;
import org.springframework.stereotype.Component;
import org.springframework.web.context.request.RequestContextHolder;
import org.springframework.web.context.request.ServletRequestAttributes;
import ua.vtc.rozklad.auth.account.Account;
import ua.vtc.rozklad.auth.avatar.AvatarService;
import ua.vtc.rozklad.auth.claim.ClaimProperties;
import ua.vtc.rozklad.auth.claim.ClaimSession;
import ua.vtc.rozklad.auth.login.ClientAddress;
import ua.vtc.rozklad.auth.login.LoginAttempts;

/**
 * Loads the Google user (Spring's {@link OidcUserService}: userinfo and its {@code sub} check) and lets
 * {@link GoogleAllowlist} decide. Every decision goes to {@code login_attempt}; a refusal is an
 * {@link OAuth2AuthenticationException} whose error code is the outcome in lower case, which
 * {@link GoogleLoginHandlers} turns into the message of the sign-in page.
 */
@Component
public class AllowlistOidcUserService implements OAuth2UserService<OidcUserRequest, OidcUser> {

    private static final Logger log = LoggerFactory.getLogger(AllowlistOidcUserService.class);

    private final OAuth2UserService<OidcUserRequest, OidcUser> delegate;
    private final GoogleAllowlist allowlist;
    private final LoginAttempts attempts;
    private final Clock clock;
    private final ClaimProperties claims;
    private final AvatarService avatars;

    @Autowired
    public AllowlistOidcUserService(GoogleAllowlist allowlist, LoginAttempts attempts, Clock clock,
            ClaimProperties claims, AvatarService avatars) {
        this(new OidcUserService(), allowlist, attempts, clock, claims, avatars);
    }

    AllowlistOidcUserService(OAuth2UserService<OidcUserRequest, OidcUser> delegate, GoogleAllowlist allowlist,
            LoginAttempts attempts, Clock clock, ClaimProperties claims, AvatarService avatars) {
        this.delegate = delegate;
        this.avatars = avatars;
        this.allowlist = allowlist;
        this.attempts = attempts;
        this.clock = clock;
        this.claims = claims;
    }

    @Override
    public OidcUser loadUser(OidcUserRequest request) {
        OidcUser google = delegate.loadUser(request);
        GoogleIdentity identity = GoogleIdentity.of(google.getIdToken());
        Instant now = clock.instant();
        // код активації з /claim цієї сесії (якщо є) використовується одним входом через Google, хоч би чим той скінчився
        Optional<UUID> claim = pendingClaim(now);
        GoogleAllowlist.Decision decision = allowlist.decide(identity, now, claim);
        attempts.record(LoginAttempts.Method.GOOGLE, LoginAttempts.hash(identity.email()), decision.accountId(),
                clientAddress(), decision.outcome(), now);
        if (!decision.allowed()) {
            log.info("google sign-in refused: {}", decision.outcome());
            throw new OAuth2AuthenticationException(new OAuth2Error(errorCode(decision.outcome(), claim.isPresent())));
        }
        Account account = decision.account();
        log.info("google sign-in accepted for account {}", account.id());
        // фото з claim picture (лише з хоста фото Google, без жодних облікових даних); збій не заважає входу
        avatars.refreshFromGoogle(account.id(), identity.picture());
        List<SimpleGrantedAuthority> authorities = account.roles().stream().sorted()
                .map(role -> new SimpleGrantedAuthority("ROLE_" + role)).toList();
        return new GoogleAccountUser(account.id(), authorities, google.getIdToken(), google.getUserInfo());
    }

    static String errorCode(LoginAttempts.Outcome outcome) {
        return outcome.name().toLowerCase(Locale.ROOT);
    }

    /** With a claim code a wrong Google account gets its own message («увійдіть акаунтом коледжу»). */
    static String errorCode(LoginAttempts.Outcome outcome, boolean claim) {
        return claim && outcome == LoginAttempts.Outcome.DOMAIN_MISMATCH ? "claim_domain" : errorCode(outcome);
    }

    private Optional<UUID> pendingClaim(Instant now) {
        if (RequestContextHolder.getRequestAttributes() instanceof ServletRequestAttributes attributes) {
            return ClaimSession.take(attributes.getRequest(), claims.pendingLifetime(), now);
        }
        return Optional.empty();
    }

    private static ClientAddress clientAddress() {
        if (RequestContextHolder.getRequestAttributes() instanceof ServletRequestAttributes attributes) {
            return ClientAddress.of(attributes.getRequest());
        }
        return new ClientAddress(null, null);
    }
}
