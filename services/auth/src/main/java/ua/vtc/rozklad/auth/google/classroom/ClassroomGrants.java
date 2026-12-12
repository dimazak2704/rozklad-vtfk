package ua.vtc.rozklad.auth.google.classroom;

import java.net.URI;
import java.net.URISyntaxException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Arrays;
import java.util.Base64;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.event.EventListener;
import org.springframework.security.oauth2.client.registration.ClientRegistration;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.util.StringUtils;
import org.springframework.web.util.UriComponentsBuilder;
import ua.vtc.rozklad.auth.account.Account;
import ua.vtc.rozklad.auth.account.AccountRepository;
import ua.vtc.rozklad.auth.account.Roles;
import ua.vtc.rozklad.auth.config.AuthServerProperties;
import ua.vtc.rozklad.auth.google.GoogleSignIn;
import ua.vtc.rozklad.auth.session.OtherSessionsRevoked;

/**
 * The teacher's own Google grant for Classroom (diploma I-01, ROADMAP 3-8c, DEC-44 provider {@code teacher}).
 * <ul>
 *   <li>{@link #start}: an incremental consent for {@link #SCOPES} with {@code access_type=offline},
 *       {@code include_granted_scopes=true}, {@code prompt=consent} (so Google returns a refresh token; left out
 *       for the development mock, which answers it with its interactive page and always issues one), PKCE,
 *       {@code hd} = the college domain and {@code login_hint} = the account's e-mail. TEACHER and ADMIN only.</li>
 *   <li>{@link #complete}: Google's redirect. The grant is kept only for a Workspace account ({@code hd} present and,
 *       when a college domain is configured, equal to it): Google allows active classes only for Workspace
 *       accounts, so a personal Gmail is refused with that hint. Both Classroom scopes must be granted (granular
 *       consent lets people untick them). The refresh token is sealed at rest ({@link GrantCipher}).</li>
 *   <li>{@link #accessToken}: a short-lived access token for core; never the refresh token. Cached until a minute
 *       before it expires.</li>
 *   <li>{@link #disconnect}: «Відключити» and sign-out everywhere: the row goes and the grant is revoked at Google.</li>
 * </ul>
 * A refused consent revokes what Google just issued unless the same Google account already holds a working grant
 * here: Google revokes a whole grant per user and client, so revoking would also kill that grant.
 */
@Service
public class ClassroomGrants {

    public static final String SCOPE_COURSES = "https://www.googleapis.com/auth/classroom.courses";
    public static final String SCOPE_ROSTERS = "https://www.googleapis.com/auth/classroom.rosters";
    static final List<String> SCOPES = List.of(SCOPE_COURSES, SCOPE_ROSTERS);
    /** The redirect URI path under the issuer: {@code <issuer>/google/classroom/callback}. */
    public static final String CALLBACK_PATH = "/google/classroom/callback";
    /** A cached access token is handed out only while it has at least this long to live. */
    static final Duration MIN_REMAINING = Duration.ofSeconds(60);
    static final String DEFAULT_RETURN_PATH = "/me/profile";
    static final String OUTCOME_PARAMETER = "classroom";
    private static final int MAX_RETURN_LENGTH = 2048;
    private static final Logger log = LoggerFactory.getLogger(ClassroomGrants.class);

    /** How a consent ended; the SPA reads it from {@code ?classroom=}. */
    enum Outcome {
        CONNECTED, DENIED, CONSUMER, DOMAIN, SCOPES, EXPIRED, UNAVAILABLE, FAILED;

        String value() {
            return name().toLowerCase(Locale.ROOT);
        }
    }

    /** What the profile shows. */
    enum State { CONNECTED, NOT_CONNECTED, RECONNECT, UNAVAILABLE }

    private final GoogleSignIn google;
    private final ClassroomGrantProperties properties;
    private final GrantCipher cipher;
    private final ClassroomGrantStore store;
    private final AccountRepository accounts;
    private final TransactionTemplate transactions;
    private final Clock clock;
    private final Set<String> returnOrigins;
    private final String defaultReturn;
    private final String redirectUri;
    private final GoogleOAuthClient oauth;
    private final ConsentIdTokens idTokens;
    private final SecureRandom random = new SecureRandom();
    private final Map<UUID, CachedToken> tokenCache = new ConcurrentHashMap<>();

    @Autowired
    public ClassroomGrants(GoogleSignIn google, ClassroomGrantProperties properties, GrantCipher cipher,
            ClassroomGrantStore store, AccountRepository accounts, TransactionTemplate transactions, Clock clock,
            AuthServerProperties server) {
        this(google, properties, cipher, store, accounts, transactions, clock, server,
                google.registration().map(registration -> client(registration, google, properties)).orElse(null),
                google.registration().map(registration -> new ConsentIdTokens(registration, google.properties().mock()))
                        .orElse(null));
    }

    ClassroomGrants(GoogleSignIn google, ClassroomGrantProperties properties, GrantCipher cipher,
            ClassroomGrantStore store, AccountRepository accounts, TransactionTemplate transactions, Clock clock,
            AuthServerProperties server, GoogleOAuthClient oauth, ConsentIdTokens idTokens) {
        this.google = google;
        this.properties = properties;
        this.cipher = cipher;
        this.store = store;
        this.accounts = accounts;
        this.transactions = transactions;
        this.clock = clock;
        this.oauth = oauth;
        this.idTokens = idTokens;
        this.redirectUri = server.issuerValue() + CALLBACK_PATH;
        Set<String> origins = new LinkedHashSet<>();
        server.webOrigins().forEach(uri -> origins.add(origin(uri)));
        origins.add(origin(server.publicWebUrl()));
        this.returnOrigins = Set.copyOf(origins);
        String site = server.publicWebUrl().toString();
        this.defaultReturn = (site.endsWith("/") ? site.substring(0, site.length() - 1) : site) + DEFAULT_RETURN_PATH;
    }

    /** Google sign-in is configured and there is a key to seal tokens with. */
    public boolean available() {
        return google.enabled() && cipher.available() && oauth != null;
    }

    /** The redirect URI the owner registers in Google Cloud Console next to the sign-in one. */
    public String redirectUri() {
        return redirectUri;
    }

    // ---------------------------------------------------------------- the person's own view (SPA)

    Status status(UUID accountId) {
        if (!available()) {
            return new Status(State.UNAVAILABLE, null, null, List.of(), demo());
        }
        return store.find(accountId)
                .map(grant -> new Status(grant.broken() ? State.RECONNECT : State.CONNECTED,
                        grant.identity().email(), grant.createdAt(), scopes(grant.scopes()), demo()))
                .orElseGet(() -> new Status(State.NOT_CONNECTED, null, null, List.of(), demo()));
    }

    /**
     * A new consent for {@code accountId}: the pending state to keep in the session and the URL to send the browser
     * to. {@code returnTo} must be an address on one of the SPA origins; otherwise the profile is used.
     */
    Started start(UUID accountId, String returnTo) {
        requireAvailable();
        Account account = staffAccount(accountId).orElseThrow(() ->
                new ClassroomGrantRefusal(ClassroomGrantRefusal.Problem.STAFF_ONLY));
        PendingConsent pending = new PendingConsent(randomToken(), randomToken(), randomToken(), account.id(),
                validReturn(returnTo).orElse(defaultReturn), clock.instant());
        ClientRegistration registration = google.registration().orElseThrow();
        UriComponentsBuilder url = UriComponentsBuilder
                .fromUriString(registration.getProviderDetails().getAuthorizationUri())
                .queryParam("response_type", "code")
                .queryParam("client_id", registration.getClientId())
                .queryParam("redirect_uri", redirectUri)
                .queryParam("scope", String.join(" ", requestedScopes()))
                .queryParam("access_type", "offline")
                .queryParam("include_granted_scopes", "true")
                .queryParam("state", pending.state())
                .queryParam("nonce", pending.nonce())
                .queryParam("code_challenge", challenge(pending.verifier()))
                .queryParam("code_challenge_method", "S256");
        if (!demo()) {
            // без prompt=consent Google не видає refresh token повторно; mock на prompt відповідає інтерактивною
            // сторінкою входу, а refresh token видає завжди
            url.queryParam("prompt", "consent");
        }
        String domain = google.properties().domain();
        if (domain != null) {
            url.queryParam("hd", domain);
        }
        if (account.email() != null && account.email().contains("@")) {
            url.queryParam("login_hint", account.email());
        }
        return new Started(pending, url.encode(StandardCharsets.UTF_8).build().toUriString());
    }

    /**
     * Google's redirect back for {@code pending} (already matched by state and taken from the session). Returns the
     * address in the SPA to send the browser to, carrying {@code ?classroom=<outcome>}.
     */
    String complete(PendingConsent pending, String code, String error) {
        return back(pending.returnTo(), finish(pending, code, error));
    }

    /** Where to send a callback without a matching consent (unknown state, no session, a replay). */
    String expired() {
        return back(defaultReturn, Outcome.EXPIRED);
    }

    /** «Відключити»: deletes the grant and revokes it at Google; false when Google could not be told. */
    Disconnected disconnect(UUID accountId) {
        Optional<ClassroomGrantStore.StoredGrant> removed = transactions.execute(status -> {
            Optional<ClassroomGrantStore.StoredGrant> grant = store.lock(accountId);
            grant.ifPresent(found -> store.delete(accountId));
            return grant;
        });
        tokenCache.remove(accountId);
        if (removed == null || removed.isEmpty()) {
            return new Disconnected(true);
        }
        return new Disconnected(revokeStored(removed.get()));
    }

    /**
     * Sign-out everywhere («Вийти на інших пристроях», P-05) also ends the grant: someone who suspects a stolen session
     * should not leave the system able to act in their Google Classroom. The same as {@link #disconnect}, quietly; a
     * failure is logged and never reaches the sign-out's answer.
     */
    @EventListener
    void onOtherSessionsRevoked(OtherSessionsRevoked event) {
        try {
            revokeOnSignOutEverywhere(event.accountId());
        } catch (RuntimeException unexpected) {
            log.error("Classroom grant of account {} was not revoked at sign-out everywhere", event.accountId(),
                    unexpected);
        }
    }

    void revokeOnSignOutEverywhere(UUID accountId) {
        boolean told = disconnect(accountId).revokedAtGoogle();
        if (!told) {
            log.warn("Classroom grant of account {} removed at sign-out everywhere; Google was not reachable to revoke it",
                    accountId);
        }
    }

    // ---------------------------------------------------------------- core (internal API)

    /** A short-lived access token for {@code accountId}'s Classroom calls. */
    AccessToken accessToken(UUID accountId) {
        requireAvailable();
        Instant now = clock.instant();
        if (staffAccount(accountId).isEmpty()) {
            // обліковий запис вимкнено чи він більше не викладач: дозвіл не має пережити це
            if (store.find(accountId).isPresent()) {
                disconnect(accountId);
            }
            throw new ClassroomGrantRefusal(ClassroomGrantRefusal.Problem.NOT_CONNECTED);
        }
        ClassroomGrantStore.StoredGrant grant = store.find(accountId)
                .orElseThrow(() -> new ClassroomGrantRefusal(ClassroomGrantRefusal.Problem.NOT_CONNECTED));
        if (grant.broken()) {
            throw new ClassroomGrantRefusal(ClassroomGrantRefusal.Problem.RECONNECT);
        }
        CachedToken cached = tokenCache.get(accountId);
        if (cached != null && cached.version() == grant.version()
                && cached.expiresAt().isAfter(now.plus(MIN_REMAINING))) {
            return new AccessToken(cached.token(), cached.expiresAt());
        }
        Optional<String> refreshToken = cipher.open(accountId, grant.keyId(), grant.refreshToken());
        if (refreshToken.isEmpty()) {
            log.warn("Classroom grant of account {} does not open with the configured keys; asking to reconnect",
                    accountId);
            broken(grant, now);
        }
        GoogleOAuthClient.TokenResponse response;
        try {
            response = oauth.refresh(refreshToken.get());
        } catch (GoogleCallException failed) {
            throw refusal(failed, grant, now);
        }
        if (response.scope() != null && !hasClassroomScopes(response.scope())) {
            log.info("Classroom scopes of account {} were withdrawn at Google; asking to reconnect", accountId);
            broken(grant, now);
        }
        Instant expiresAt = now.plusSeconds(Math.max(1, response.expiresInSeconds()));
        tokenCache.put(accountId, new CachedToken(grant.version(), response.accessToken(), expiresAt));
        return new AccessToken(response.accessToken(), expiresAt);
    }

    // ---------------------------------------------------------------- internals

    private Outcome finish(PendingConsent pending, String code, String error) {
        if (pending.startedAt().plus(properties.consentTtl()).isBefore(clock.instant())) {
            return Outcome.EXPIRED;
        }
        if (StringUtils.hasText(error)) {
            return "access_denied".equals(error) ? Outcome.DENIED : Outcome.FAILED;
        }
        if (!StringUtils.hasText(code) || !available()) {
            return Outcome.FAILED;
        }
        GoogleOAuthClient.TokenResponse tokens;
        try {
            tokens = oauth.exchangeCode(code, pending.verifier(), redirectUri);
        } catch (GoogleCallException failed) {
            log.info("Classroom consent of account {}: code exchange failed ({})", pending.accountId(),
                    failed.getMessage());
            return failed.kind() == GoogleCallException.Kind.UNAVAILABLE ? Outcome.UNAVAILABLE : Outcome.FAILED;
        }
        ConsentIdTokens.Identity identity;
        try {
            identity = idTokens.verify(tokens.idToken(), pending.nonce());
        } catch (GoogleCallException invalid) {
            log.warn("Classroom consent of account {}: {}", pending.accountId(), invalid.getMessage());
            discard(tokens, pending.accountId(), null);
            return Outcome.FAILED;
        }
        Outcome refused = refusal(pending.accountId(), identity, tokens);
        if (refused != null) {
            discard(tokens, pending.accountId(), identity.subject());
            return refused;
        }
        Optional<ClassroomGrantStore.StoredGrant> replaced = save(pending.accountId(), identity, tokens);
        // інший обліковий запис Google: його попередній дозвіл більше не потрібен. Той самий — не відкликаємо,
        // бо Google відкликає дозвіл цілком і зачепив би щойно виданий
        replaced.filter(old -> !old.identity().subject().equals(identity.subject())).ifPresent(this::revokeStored);
        log.info("Classroom grant of account {} connected", pending.accountId());
        return Outcome.CONNECTED;
    }

    /** Why a consent that Google completed is still not kept, or {@code null} when it is fine. */
    private Outcome refusal(UUID accountId, ConsentIdTokens.Identity identity, GoogleOAuthClient.TokenResponse tokens) {
        if (identity.hostedDomain() == null) {
            log.info("Classroom consent of account {} refused: a personal Google account", accountId);
            return Outcome.CONSUMER;
        }
        String domain = google.properties().domain();
        if (domain != null && !domain.equals(identity.hostedDomain())) {
            log.info("Classroom consent of account {} refused: another Workspace domain", accountId);
            return Outcome.DOMAIN;
        }
        if (identity.email() == null || !identity.emailVerified()) {
            log.info("Classroom consent of account {} refused: unverified e-mail", accountId);
            return Outcome.FAILED;
        }
        if (!hasClassroomScopes(grantedScopes(tokens))) {
            log.info("Classroom consent of account {} refused: Classroom scopes not granted", accountId);
            return Outcome.SCOPES;
        }
        if (tokens.refreshToken() == null) {
            log.warn("Classroom consent of account {}: Google returned no refresh token", accountId);
            return Outcome.FAILED;
        }
        if (staffAccount(accountId).isEmpty()) {
            log.info("Classroom consent of account {} refused: not an active teacher or admin", accountId);
            return Outcome.FAILED;
        }
        return null;
    }

    private Optional<ClassroomGrantStore.StoredGrant> save(UUID accountId, ConsentIdTokens.Identity identity,
            GoogleOAuthClient.TokenResponse tokens) {
        GrantCipher.Sealed sealed = cipher.seal(accountId, tokens.refreshToken());
        String scopes = String.join(" ", scopes(grantedScopes(tokens)));
        var googleIdentity = new ClassroomGrantStore.GoogleIdentity(identity.subject(), identity.email(),
                identity.hostedDomain());
        Optional<ClassroomGrantStore.StoredGrant> previous = transactions.execute(status -> {
            Optional<ClassroomGrantStore.StoredGrant> old = store.lock(accountId);
            store.upsert(accountId, googleIdentity, scopes, sealed, clock.instant());
            return old;
        });
        tokenCache.remove(accountId);
        return previous == null ? Optional.empty() : previous;
    }

    /** Revokes freshly issued tokens of a refused consent, unless that Google account already has a grant here. */
    private void discard(GoogleOAuthClient.TokenResponse tokens, UUID accountId, String subject) {
        boolean sameGoogleAccountConnected = subject != null && store.find(accountId)
                .filter(grant -> grant.identity().subject().equals(subject)).isPresent();
        if (sameGoogleAccountConnected) {
            return;
        }
        boolean refresh = tokens.refreshToken() != null;
        try {
            oauth.revoke(refresh ? tokens.refreshToken() : tokens.accessToken(), refresh);
        } catch (GoogleCallException unavailable) {
            log.warn("Classroom consent of account {}: refused tokens could not be revoked ({})", accountId,
                    unavailable.getMessage());
        }
    }

    private boolean revokeStored(ClassroomGrantStore.StoredGrant grant) {
        Optional<String> token = cipher.open(grant.accountId(), grant.keyId(), grant.refreshToken());
        if (token.isEmpty() || oauth == null) {
            return false;
        }
        try {
            oauth.revoke(token.get(), true);
            return true;
        } catch (GoogleCallException unavailable) {
            log.warn("Classroom grant of account {} could not be revoked at Google ({})", grant.accountId(),
                    unavailable.getMessage());
            return false;
        }
    }

    private ClassroomGrantRefusal refusal(GoogleCallException failed, ClassroomGrantStore.StoredGrant grant,
            Instant now) {
        return switch (failed.kind()) {
            case INVALID_GRANT -> {
                log.info("Classroom grant of account {} was revoked or expired at Google; asking to reconnect",
                        grant.accountId());
                store.markBroken(grant.accountId(), grant.version(), now);
                tokenCache.remove(grant.accountId());
                yield new ClassroomGrantRefusal(ClassroomGrantRefusal.Problem.RECONNECT);
            }
            case UNAVAILABLE -> new ClassroomGrantRefusal(ClassroomGrantRefusal.Problem.GOOGLE_UNAVAILABLE);
            case REJECTED -> {
                log.warn("Classroom token refresh of account {} rejected: {}", grant.accountId(), failed.getMessage());
                yield new ClassroomGrantRefusal(ClassroomGrantRefusal.Problem.GOOGLE_REJECTED);
            }
        };
    }

    private void broken(ClassroomGrantStore.StoredGrant grant, Instant now) {
        store.markBroken(grant.accountId(), grant.version(), now);
        tokenCache.remove(grant.accountId());
        throw new ClassroomGrantRefusal(ClassroomGrantRefusal.Problem.RECONNECT);
    }

    private Optional<Account> staffAccount(UUID accountId) {
        return accounts.findById(accountId)
                .filter(account -> account.enabled() && !account.revoked() && Roles.anyStaff(account.roles()));
    }

    private void requireAvailable() {
        if (!available()) {
            throw new ClassroomGrantRefusal(ClassroomGrantRefusal.Problem.UNAVAILABLE);
        }
    }

    private boolean demo() {
        return google.properties().mock();
    }

    private static List<String> requestedScopes() {
        return List.of("openid", "email", SCOPE_COURSES, SCOPE_ROSTERS);
    }

    /**
     * The scopes a consent granted. Google always lists them; RFC 6749 §5.1 lets a server leave {@code scope} out
     * when it granted exactly what was asked (the development mock does), so absent means the requested scopes.
     */
    private static String grantedScopes(GoogleOAuthClient.TokenResponse tokens) {
        return tokens.scope() != null ? tokens.scope() : String.join(" ", requestedScopes());
    }

    static boolean hasClassroomScopes(String granted) {
        return scopes(granted).containsAll(SCOPES);
    }

    static List<String> scopes(String value) {
        if (value == null || value.isBlank()) {
            return List.of();
        }
        return Arrays.stream(value.trim().split("\\s+")).distinct().sorted().toList();
    }

    /**
     * {@code value} if it is an absolute http(s) address without user info on one of the SPA origins; only printable
     * ASCII without a backslash passes.
     */
    Optional<String> validReturn(String value) {
        if (value == null || value.isEmpty() || value.length() > MAX_RETURN_LENGTH
                || value.chars().anyMatch(c -> c < 0x21 || c == '\\' || c > 0x7e)) {
            return Optional.empty();
        }
        try {
            URI uri = new URI(value);
            String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase(Locale.ROOT);
            if (!uri.isAbsolute() || uri.isOpaque() || uri.getRawUserInfo() != null || uri.getHost() == null
                    || !(scheme.equals("http") || scheme.equals("https"))) {
                return Optional.empty();
            }
            return returnOrigins.contains(origin(uri)) ? Optional.of(value) : Optional.empty();
        } catch (URISyntaxException malformed) {
            return Optional.empty();
        }
    }

    private static String back(String returnTo, Outcome outcome) {
        return UriComponentsBuilder.fromUriString(returnTo)
                .replaceQueryParam(OUTCOME_PARAMETER, outcome.value())
                .build().toUriString();
    }

    private static String origin(URI uri) {
        String value = uri.getScheme().toLowerCase(Locale.ROOT) + "://" + uri.getHost().toLowerCase(Locale.ROOT);
        return uri.getPort() > 0 ? value + ":" + uri.getPort() : value;
    }

    private String randomToken() {
        byte[] bytes = new byte[32];
        random.nextBytes(bytes);
        return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
    }

    static String challenge(String verifier) {
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256").digest(verifier.getBytes(StandardCharsets.US_ASCII));
            return Base64.getUrlEncoder().withoutPadding().encodeToString(digest);
        } catch (NoSuchAlgorithmException impossible) {
            throw new IllegalStateException(impossible);
        }
    }

    private static GoogleOAuthClient client(ClientRegistration registration, GoogleSignIn google,
            ClassroomGrantProperties properties) {
        String revocation = google.properties().mock() && StringUtils.hasText(properties.revocationUri())
                ? properties.revocationUri().strip()
                : ClassroomGrantProperties.GOOGLE_REVOCATION_URI;
        return new GoogleOAuthClient(registration.getClientId(), registration.getClientSecret(),
                URI.create(registration.getProviderDetails().getTokenUri()), URI.create(revocation),
                properties.timeout(), google.properties().mock());
    }

    /** The profile's view of the grant. {@code demo}: the Google mock of a development stand answers. */
    record Status(State state, String googleEmail, Instant connectedAt, List<String> scopes, boolean demo) {
    }

    record Started(PendingConsent pending, String authorizationUrl) {
    }

    record Disconnected(boolean revokedAtGoogle) {
    }

    /** What core gets: never the refresh token. */
    record AccessToken(String accessToken, Instant expiresAt) {

        @Override
        public String toString() {
            return "AccessToken[expiresAt=" + expiresAt + "]";
        }
    }

    private record CachedToken(long version, String token, Instant expiresAt) {

        @Override
        public String toString() {
            return "CachedToken[version=" + version + ", expiresAt=" + expiresAt + "]";
        }
    }
}
