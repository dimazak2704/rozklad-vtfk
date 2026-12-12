package ua.vtc.rozklad.auth.claim;

import static org.assertj.core.api.Assertions.assertThat;

import java.net.URI;
import java.net.http.HttpResponse;
import java.security.SecureRandom;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.HexFormat;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.context.TestPropertySource;
import ua.vtc.rozklad.auth.support.AuthIntegrationTest;
import ua.vtc.rozklad.auth.support.Browser;
import ua.vtc.rozklad.auth.support.Browsers;
import ua.vtc.rozklad.auth.support.GoogleMock;
import ua.vtc.rozklad.auth.support.OidcClient;
import ua.vtc.rozklad.auth.support.TestAccounts;

/**
 * Claim codes end to end in auth (ROADMAP §5.8) with the Google mock and the college domain, configured exactly like
 * {@code GoogleLoginIT} (one shared context): core registers a hashed ticket, the browser enters the code on
 * {@code /auth/claim/start}, the next Google sign-in creates the prepared STUDENT account and uses the ticket. Plus
 * every refusal: origin, malformed, unknown, gone (410), a signed-in browser, a race of two browsers, the throttle,
 * the internal API rules, and that the code never reaches the log.
 */
@AuthIntegrationTest
@Import(GoogleMock.class)
@TestPropertySource(properties = {
        "app.auth.google.client-id=" + GoogleMock.CLIENT_ID,
        "app.auth.google.client-secret=" + GoogleMock.CLIENT_SECRET,
        "app.auth.google.mock=true",
        "app.auth.google.hosted-domain=vtc.vn.ua"})
@ExtendWith(OutputCaptureExtension.class)
class ClaimFlowIT {

    private static final String DOMAIN = "vtc.vn.ua";
    private static final String ORIGIN = "http://localhost:8088";
    private static final String TICKETS = "/auth/internal/accounts/claim-tickets";
    private static final String ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
    private static final SecureRandom RANDOM = new SecureRandom();
    private static final AtomicInteger NETWORK = new AtomicInteger(10);

    @Autowired
    private Browsers browsers;

    @Autowired
    private TestAccounts accounts;

    @Autowired
    private GoogleMock.Users google;

    @Autowired
    private JdbcClient jdbc;

    private Browser core;
    private String bearer;

    @BeforeEach
    void setUp() {
        core = browsers.open();
        bearer = "Bearer " + OidcClient.serviceToken(core, "rozklad-core", AuthIntegrationTest.CORE_SECRET,
                "accounts.manage");
    }

    @Test
    void theCodeCreatesThePreparedStudentAccountThroughGoogle(CapturedOutput output) {
        UUID account = UUID.randomUUID();
        String code = code();
        UUID ticket = register(account, code, null);
        Browser browser = student();

        HttpResponse<String> started = start(browser, dashed(code));
        assertThat(started.statusCode()).as(started.body()).isEqualTo(200);
        assertThat(OidcClient.json(started.body()).path("studentHint").asString()).isEqualTo("Зразкова Н.");
        assertThat(OidcClient.json(started.body()).path("groupCode").asString()).isEqualTo("4КІ1");
        assertThat(started.headers().firstValue("Cache-Control")).get().asString().contains("no-store");

        // SPA веде на вхід; сторінка входу одразу передає браузер Google
        String verifier = OidcClient.verifier();
        HttpResponse<String> toGoogle = browser.follow(browser.get(OidcClient.authorizeUrl(verifier, "c1", null),
                "Accept", "text/html"));
        assertThat(Browser.location(toGoogle)).contains("/google/authorize");
        String email = TestAccounts.email(DOMAIN);
        google.nextUser("google-" + UUID.randomUUID(), email, true, DOMAIN);
        HttpResponse<String> back = callback(browser, Browser.location(toGoogle));
        HttpResponse<String> spa = browser.follow(back);
        assertThat(Browser.location(spa)).startsWith(OidcClient.WEB_CALLBACK);
        Map<String, String> params = Browser.query(Browser.location(spa));
        OidcClient.Tokens tokens = OidcClient.exchange(browser, params.get("code"), verifier);

        assertThat(tokens.accessClaims().path("sub").asString()).isEqualTo(account.toString());
        assertThat(tokens.accessClaims().path("roles").toString()).contains("STUDENT").doesNotContain("TEACHER");
        assertThat(state(ticket)).isEqualTo("USED");
        assertThat(jdbc.sql("SELECT email FROM account WHERE id = ?").param(account).query(String.class).single())
                .isEqualTo(email);
        assertThat(jdbc.sql("SELECT password_hash IS NULL FROM account WHERE id = ?").param(account)
                .query(Boolean.class).single()).isTrue();
        assertThat(jdbc.sql("SELECT outcome FROM login_attempt WHERE account_id = ? ORDER BY id").param(account)
                .query(String.class).list()).containsExactly("CLAIM_STARTED", "SUCCESS");
        // код використано: повтор — 410
        HttpResponse<String> again = start(student(), code);
        assertThat(again.statusCode()).isEqualTo(410);
        assertThat(OidcClient.json(again.body()).path("claimState").asString()).isEqualTo("USED");
        assertThat(output.getAll()).doesNotContain(code).doesNotContain(dashed(code));
    }

    @Test
    void anExistingStudentAccountIsBoundInsteadOfCreated() {
        TestAccounts.Created existing = accounts.grant("STUDENT", TestAccounts.email(DOMAIN));
        String code = code();
        UUID ticket = register(existing.id(), code, null);
        Browser browser = student();
        assertThat(start(browser, code).statusCode()).isEqualTo(200);

        google.nextUser("google-" + UUID.randomUUID(), TestAccounts.email(DOMAIN), true, DOMAIN);
        HttpResponse<String> back = callback(browser, Browser.location(browser.get("/auth/login")));

        assertThat(Browser.location(back)).doesNotContain("error");
        assertThat(state(ticket)).isEqualTo("USED");
        assertThat(jdbc.sql("SELECT count(*) FROM federated_identity WHERE account_id = ?").param(existing.id())
                .query(Long.class).single()).isOne();
    }

    @Test
    void twoBrowsersWithOneCodeOnlyTheFirstWins() {
        UUID account = UUID.randomUUID();
        String code = code();
        UUID ticket = register(account, code, null);
        Browser first = student();
        Browser second = student();
        assertThat(start(first, code).statusCode()).isEqualTo(200);
        assertThat(start(second, code).statusCode()).isEqualTo(200);

        google.nextUser("google-" + UUID.randomUUID(), TestAccounts.email(DOMAIN), true, DOMAIN);
        assertThat(Browser.location(callback(first, Browser.location(first.get("/auth/login")))))
                .doesNotContain("error");
        google.nextUser("google-" + UUID.randomUUID(), TestAccounts.email(DOMAIN), true, DOMAIN);
        HttpResponse<String> late = callback(second, Browser.location(second.get("/auth/login")));

        assertThat(Browser.location(late)).isEqualTo("/auth/login?error=claim_invalid");
        assertThat(second.get(Browser.location(late)).body()).contains("Код активації вже недійсний");
        assertThat(state(ticket)).isEqualTo("USED");
        assertThat(jdbc.sql("SELECT count(*) FROM federated_identity WHERE account_id = ?").param(account)
                .query(Long.class).single()).isOne();
    }

    @Test
    void aPersonalGoogleAccountIsRefusedAndTheCodeStaysOpen() {
        UUID account = UUID.randomUUID();
        String code = code();
        UUID ticket = register(account, code, null);
        Browser browser = student();
        assertThat(start(browser, code).statusCode()).isEqualTo(200);

        google.nextUser("google-" + UUID.randomUUID(), "someone." + UUID.randomUUID() + "@gmail.com", true, null);
        HttpResponse<String> back = callback(browser, Browser.location(browser.get("/auth/login")));

        assertThat(Browser.location(back)).isEqualTo("/auth/login?error=claim_domain");
        assertThat(browser.get(Browser.location(back)).body()).contains("корпоративним Google-акаунтом коледжу");
        assertThat(state(ticket)).isEqualTo("OPEN");
        assertThat(jdbc.sql("SELECT count(*) FROM account WHERE id = ?").param(account).query(Long.class).single())
                .isZero();
        // код спожито цим входом: наступна сторінка входу — звичайна, без переходу на Google
        assertThat(browser.get("/auth/login").statusCode()).isEqualTo(200);
    }

    @Test
    void unknownMalformedAndGoneCodesAreRefusedWithTheirStatus() {
        UUID untouched = register(UUID.randomUUID(), code(), null);
        String revokedCode = code();
        UUID revoked = register(UUID.randomUUID(), revokedCode, null);
        assertThat(core.json("DELETE", TICKETS + "/" + revoked, null, "Authorization", bearer).statusCode())
                .isEqualTo(204);
        String expiredCode = code();
        UUID expired = register(UUID.randomUUID(), expiredCode, null);
        jdbc.sql("UPDATE claim_ticket SET expires_at = now() - interval '1 minute' WHERE id = ?").param(expired)
                .update();
        Browser browser = student();

        HttpResponse<String> unknown = start(browser, code());
        HttpResponse<String> malformed = start(browser, "НЕ-КОД");
        HttpResponse<String> gone = start(browser, revokedCode);
        HttpResponse<String> late = start(browser, expiredCode);

        assertThat(unknown.statusCode()).isEqualTo(404);
        assertThat(OidcClient.json(unknown.body()).path("code").asString()).isEqualTo("claim-not-found");
        assertThat(malformed.statusCode()).isEqualTo(400);
        assertThat(gone.statusCode()).isEqualTo(410);
        assertThat(OidcClient.json(gone.body()).path("claimState").asString()).isEqualTo("REVOKED");
        assertThat(late.statusCode()).isEqualTo(410);
        assertThat(OidcClient.json(late.body()).path("claimState").asString()).isEqualTo("EXPIRED");
        assertThat(state(untouched)).isEqualTo("OPEN");
        // жоден із них не лишив коду в сесії
        assertThat(browser.get("/auth/login").statusCode()).isEqualTo(200);
    }

    @Test
    void onlyTheSiteMayStartAndASignedInBrowserIsToldToSignOut() {
        String code = code();
        register(UUID.randomUUID(), code, null);
        Browser browser = student();

        assertThat(browser.json("POST", "/auth/claim/start", body(code)).statusCode()).isEqualTo(403);
        assertThat(browser.json("POST", "/auth/claim/start", body(code), "Origin", "https://evil.example")
                .statusCode()).isEqualTo(403);

        // the dev SPA on its own port may call with credentials; another site gets no CORS headers
        HttpResponse<String> preflight = browser.json("OPTIONS", "/auth/claim/start", null, "Origin",
                "http://localhost:5180", "Access-Control-Request-Method", "POST", "Access-Control-Request-Headers",
                "content-type");
        assertThat(preflight.statusCode()).isEqualTo(200);
        assertThat(preflight.headers().firstValue("Access-Control-Allow-Origin")).hasValue("http://localhost:5180");
        assertThat(preflight.headers().firstValue("Access-Control-Allow-Credentials")).hasValue("true");
        assertThat(browser.json("OPTIONS", "/auth/claim/start", null, "Origin", "https://evil.example",
                "Access-Control-Request-Method", "POST").headers().firstValue("Access-Control-Allow-Origin")).isEmpty();

        TestAccounts.Created teacher = accounts.teacher();
        Browser signedIn = student();
        signedIn.signIn(teacher.username(), TestAccounts.PASSWORD);
        HttpResponse<String> conflict = start(signedIn, code);
        assertThat(conflict.statusCode()).isEqualTo(409);
        assertThat(OidcClient.json(conflict.body()).path("code").asString()).isEqualTo("claim-signed-in");
    }

    @Test
    void cancelForgetsTheCode() {
        String code = code();
        register(UUID.randomUUID(), code, null);
        Browser browser = student();
        assertThat(start(browser, code).statusCode()).isEqualTo(200);
        assertThat(Browser.location(browser.get("/auth/login"))).isEqualTo("/auth/oauth2/authorization/google");

        assertThat(browser.json("POST", "/auth/claim/cancel", null, "Origin", ORIGIN).statusCode()).isEqualTo(204);

        assertThat(browser.get("/auth/login").statusCode()).isEqualTo(200);
    }

    @Test
    void manyWrongCodesFromOneNetworkAreThrottledEvenForAGoodOne() {
        String good = code();
        register(UUID.randomUUID(), good, null);
        Browser browser = student();
        for (int i = 0; i < 20; i++) {
            assertThat(start(browser, code()).statusCode()).isEqualTo(404);
        }

        HttpResponse<String> throttled = start(browser, good);

        assertThat(throttled.statusCode()).isEqualTo(429);
        assertThat(throttled.headers().firstValue("Retry-After")).isPresent();
        // інша мережа не постраждала
        assertThat(start(student(), good).statusCode()).isEqualTo(200);
    }

    @Test
    void theInternalApiRegistersIdempotentlyAndKeepsOneOpenTicketPerAccount() {
        UUID account = UUID.randomUUID();
        String code = code();
        UUID first = UUID.randomUUID();
        String body = registration(first, account, code, null);

        assertThat(core.json("POST", TICKETS, body, "Authorization", bearer).statusCode()).isEqualTo(201);
        assertThat(core.json("POST", TICKETS, body, "Authorization", bearer).statusCode()).isEqualTo(200);
        UUID second = register(account, code(), null);

        assertThat(state(first)).isEqualTo("REVOKED");
        assertThat(state(second)).isEqualTo("OPEN");
        // той самий код удруге — конфлікт
        HttpResponse<String> taken = core.json("POST", TICKETS, registration(UUID.randomUUID(), UUID.randomUUID(),
                code, null), "Authorization", bearer);
        assertThat(taken.statusCode()).isEqualTo(409);
        assertThat(OidcClient.json(taken.body()).path("code").asString()).isEqualTo("code-taken");
        // відкликання вже використаного чи відкликаного — 204 без змін; невідомого — 404
        assertThat(core.json("DELETE", TICKETS + "/" + first, null, "Authorization", bearer).statusCode())
                .isEqualTo(204);
        assertThat(core.json("DELETE", TICKETS + "/" + UUID.randomUUID(), null, "Authorization", bearer)
                .statusCode()).isEqualTo(404);
    }

    @Test
    void theInternalApiRefusesStaffAccountsBadInputAndOtherCallers() {
        TestAccounts.Created teacher = accounts.grant("TEACHER", TestAccounts.email(DOMAIN));
        HttpResponse<String> staff = core.json("POST", TICKETS, registration(UUID.randomUUID(), teacher.id(), code(),
                null), "Authorization", bearer);
        assertThat(staff.statusCode()).isEqualTo(409);
        assertThat(OidcClient.json(staff.body()).path("code").asString()).isEqualTo("account-is-staff");

        String tooLong = """
                {"id":"%s","codeHash":"%s","accountId":"%s","displayName":"Зразкова Ніна","studentHint":"Зразкова Н.",
                 "expiresAt":"%s"}""".formatted(UUID.randomUUID(), hash(code()), UUID.randomUUID(),
                Instant.now().plus(30, ChronoUnit.DAYS));
        assertThat(core.json("POST", TICKETS, tooLong, "Authorization", bearer).statusCode()).isEqualTo(400);
        assertThat(core.json("POST", TICKETS, "{\"id\":\"" + UUID.randomUUID() + "\",\"codeHash\":\"xyz\"}",
                "Authorization", bearer).statusCode()).isEqualTo(400);

        String notification = OidcClient.serviceToken(core, "rozklad-notification",
                AuthIntegrationTest.NOTIFICATION_SECRET, null);
        String body = registration(UUID.randomUUID(), UUID.randomUUID(), code(), null);
        assertThat(core.json("POST", TICKETS, body).statusCode()).isEqualTo(401);
        assertThat(core.json("POST", TICKETS, body, "Authorization", "Bearer " + notification).statusCode())
                .isEqualTo(403);
    }

    @Test
    void theTicketDomainNarrowsTheGoogleAccount() {
        UUID account = UUID.randomUUID();
        String code = code();
        UUID ticket = register(account, code, "students." + DOMAIN);
        Browser browser = student();
        assertThat(start(browser, code).statusCode()).isEqualTo(200);

        google.nextUser("google-" + UUID.randomUUID(), TestAccounts.email(DOMAIN), true, DOMAIN);
        HttpResponse<String> back = callback(browser, Browser.location(browser.get("/auth/login")));

        assertThat(Browser.location(back)).isEqualTo("/auth/login?error=claim_domain");
        assertThat(state(ticket)).isEqualTo("OPEN");
    }

    /** A browser from a network of its own, so the throttle of one test never touches another. */
    private Browser student() {
        Browser browser = browsers.open();
        browser.forwardedFor("198.51." + NETWORK.incrementAndGet() + ".7");
        return browser;
    }

    private static HttpResponse<String> start(Browser browser, String code) {
        return browser.json("POST", "/auth/claim/start", body(code), "Origin", ORIGIN);
    }

    private static String body(String code) {
        return "{\"code\":\"" + code + "\"}";
    }

    /** The browser at the Google start: the mock's authorize step and our callback. */
    private HttpResponse<String> callback(Browser browser, String googleStart) {
        String start = googleStart.startsWith("http") ? googleStart
                : Browser.location(browser.get(googleStart));
        URI back = google.authorize(start);
        HttpResponse<String> response = browser.get(back.getRawPath() + "?" + back.getRawQuery(),
                "X-Forwarded-Host", "localhost:8088", "X-Forwarded-Port", "8088", "X-Forwarded-Proto", "http",
                "Accept", "text/html");
        assertThat(response.statusCode()).as(response.body()).isEqualTo(302);
        return response;
    }

    private UUID register(UUID account, String code, String emailDomain) {
        UUID id = UUID.randomUUID();
        HttpResponse<String> response = core.json("POST", TICKETS, registration(id, account, code, emailDomain),
                "Authorization", bearer);
        assertThat(response.statusCode()).as(response.body()).isEqualTo(201);
        return id;
    }

    private String state(UUID ticket) {
        HttpResponse<String> response = core.get(TICKETS + "/" + ticket, "Authorization", bearer);
        assertThat(response.statusCode()).isEqualTo(200);
        return OidcClient.json(response.body()).path("state").asString();
    }

    private static String registration(UUID id, UUID account, String code, String emailDomain) {
        return """
                {"id":"%s","codeHash":"%s","accountId":"%s","displayName":"Зразкова Ніна","studentHint":"Зразкова Н.",
                 "groupCode":"4КІ1","emailDomain":%s,"expiresAt":"%s"}""".formatted(id, hash(code), account,
                emailDomain == null ? "null" : "\"" + emailDomain + "\"", Instant.now().plus(72, ChronoUnit.HOURS));
    }

    private static String hash(String code) {
        return HexFormat.of().formatHex(ClaimCodes.hash(code));
    }

    private static String code() {
        StringBuilder out = new StringBuilder();
        for (int i = 0; i < ClaimCodes.LENGTH; i++) {
            out.append(ALPHABET.charAt(RANDOM.nextInt(ALPHABET.length())));
        }
        return out.toString();
    }

    private static String dashed(String code) {
        return code.substring(0, 5) + "-" + code.substring(5);
    }
}
