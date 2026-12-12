package ua.vtc.rozklad.auth.google.classroom;

import static org.assertj.core.api.Assertions.assertThat;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.Base64;
import java.util.Map;
import java.util.UUID;
import no.nav.security.mock.oauth2.MockOAuth2Server;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.context.DynamicPropertyRegistrar;
import org.springframework.test.context.TestPropertySource;
import tools.jackson.databind.JsonNode;
import ua.vtc.rozklad.auth.support.AuthIntegrationTest;
import ua.vtc.rozklad.auth.support.Browser;
import ua.vtc.rozklad.auth.support.Browsers;
import ua.vtc.rozklad.auth.support.GoogleMock;
import ua.vtc.rozklad.auth.support.OidcClient;
import ua.vtc.rozklad.auth.support.TestAccounts;

/**
 * The teacher's Classroom grant end to end against the in-process Google mock: consent from the SPA, the callback
 * bound to the browser's session, sealed storage, core's short-lived token, «Відключити», sign-out everywhere and a
 * grant revoked at Google. No real Google anywhere.
 */
@AuthIntegrationTest
@ExtendWith(OutputCaptureExtension.class)
@Import({GoogleMock.class, ClassroomGrantIT.MockRevocation.class})
@TestPropertySource(properties = {
        "app.auth.google.client-id=" + GoogleMock.CLIENT_ID,
        "app.auth.google.client-secret=" + GoogleMock.CLIENT_SECRET,
        "app.auth.google.mock=true",
        "app.auth.google.hosted-domain=" + ClassroomGrantIT.DOMAIN})
class ClassroomGrantIT {

    static final String DOMAIN = "college.example.ua";
    private static final String GRANT = "/auth/api/account/google-classroom";
    private static final String TOKEN = "/auth/internal/google/classroom-token";
    private static final String RETURN = "http://localhost:5180/me/profile?tab=security";

    @Autowired
    private Browsers browsers;

    @Autowired
    private TestAccounts accounts;

    @Autowired
    private GoogleMock.Users google;

    @Autowired
    private MockOAuth2Server googleServer;

    @Autowired
    private GrantCipher cipher;

    @Autowired
    private JdbcClient jdbc;

    /** Points the revocation at the mock (honoured only in mock mode). */
    @TestConfiguration(proxyBeanMethods = false)
    static class MockRevocation {

        @Bean
        DynamicPropertyRegistrar classroomRevocation(MockOAuth2Server server) {
            return registry -> registry.add("app.auth.google.classroom.revocation-uri",
                    () -> server.revocationEndpointUrl(GoogleMock.ISSUER_ID).toString());
        }
    }

    @Test
    void aTeacherConnectsAndCoreGetsAShortLivedTokenThatIsNeverLogged(CapturedOutput output) {
        Teacher teacher = signedInTeacher();
        assertThat(state(teacher)).isEqualTo("NOT_CONNECTED");

        String back = connect(teacher, "google-" + UUID.randomUUID(), DOMAIN);

        assertThat(back).isEqualTo(RETURN + "&classroom=connected");
        JsonNode status = OidcClient.json(teacher.browser().get(GRANT, bearer(teacher.token())).body());
        assertThat(status.path("state").asString()).isEqualTo("CONNECTED");
        assertThat(status.path("googleEmail").asString()).isEqualTo(teacher.email());
        assertThat(status.path("demo").asBoolean()).isTrue();
        assertThat(status.path("scopes").toString()).contains("classroom.courses").contains("classroom.rosters");

        String refreshToken = storedRefreshToken(teacher.id());
        byte[] stored = jdbc.sql("SELECT refresh_token FROM google_classroom_grant WHERE account_id = ?")
                .param(teacher.id()).query(byte[].class).single();
        assertThat(new String(stored, StandardCharsets.ISO_8859_1)).doesNotContain(refreshToken);

        HttpResponse<String> token = tokenFor(teacher.id(), coreToken());
        assertThat(token.statusCode()).as(token.body()).isEqualTo(200);
        assertThat(token.headers().firstValue("Cache-Control")).hasValueSatisfying(v -> assertThat(v).contains("no-store"));
        JsonNode body = OidcClient.json(token.body());
        String accessToken = body.path("accessToken").asString();
        assertThat(accessToken).isNotBlank();
        assertThat(Instant.parse(body.path("expiresAt").asString())).isAfter(Instant.now());
        assertThat(token.body()).doesNotContain(refreshToken).doesNotContain("refresh");

        assertThat(output.getAll()).doesNotContain(refreshToken).doesNotContain(accessToken);
    }

    @Test
    void withoutAGrantCoreGetsTheConnectProblem() {
        Teacher teacher = signedInTeacher();

        HttpResponse<String> token = tokenFor(teacher.id(), coreToken());

        assertThat(token.statusCode()).isEqualTo(409);
        JsonNode problem = OidcClient.json(token.body());
        assertThat(problem.path("code").asString()).isEqualTo("classroom-not-connected");
        assertThat(problem.path("detail").asString()).isEqualTo("Підключіть Google Classroom у своєму профілі.");
        // core's TeacherClassroomGatewayTest answers with the same shared fixture
        JsonNode fixture = sharedFixture("classroom-token.problem.json");
        for (String field : new String[] {"type", "title", "status", "detail", "code"}) {
            assertThat(problem.path(field)).as(field).isEqualTo(fixture.path(field));
        }
        assertThat(tokenFor(UUID.randomUUID(), coreToken()).statusCode()).isEqualTo(409);
        assertThat(browsers.open().json("POST", TOKEN, "{\"accountId\":\"nope\"}", bearer(coreToken())).statusCode())
                .isEqualTo(400);
        assertThat(browsers.open().json("POST", TOKEN, "{}", bearer(coreToken())).statusCode()).isEqualTo(400);
    }

    @Test
    void onlyCoresServiceTokenReachesTheTokenEndpoint() {
        Teacher teacher = signedInTeacher();
        Browser browser = browsers.open();
        String notification = OidcClient.serviceToken(browser, "rozklad-notification",
                AuthIntegrationTest.NOTIFICATION_SECRET, null);
        String importer = OidcClient.serviceToken(browser, "rozklad-importer", AuthIntegrationTest.IMPORTER_SECRET,
                null);
        String coreWithAccountsScope = OidcClient.serviceToken(browser, "rozklad-core", AuthIntegrationTest.CORE_SECRET,
                "accounts.manage");

        assertThat(browser.json("POST", TOKEN, body(teacher.id())).statusCode()).isEqualTo(401);
        assertThat(tokenFor(teacher.id(), notification).statusCode()).isEqualTo(403);
        assertThat(tokenFor(teacher.id(), importer).statusCode()).isEqualTo(403);
        assertThat(tokenFor(teacher.id(), teacher.token()).statusCode()).isEqualTo(403);
        assertThat(tokenFor(teacher.id(), coreWithAccountsScope).statusCode()).isEqualTo(409);
        assertThat(tokenFor(teacher.id(), coreToken()).statusCode()).isEqualTo(409);
        // the accounts API still demands its scope: the plain core token does not open it
        assertThat(browser.get("/auth/internal/accounts/" + teacher.id(), bearer(coreToken())).statusCode())
                .isEqualTo(403);
    }

    @Test
    void aStudentCannotConnectClassroom() {
        Browser browser = browsers.open();
        TestAccounts.Created student = accounts.create("STUDENT");
        String token = OidcClient.signIn(browser, student.username(), TestAccounts.PASSWORD).accessToken();

        HttpResponse<String> status = browser.get(GRANT, bearer(token));
        HttpResponse<String> start = browser.json("POST", GRANT + "/start", "{}", bearer(token));

        assertThat(status.statusCode()).isEqualTo(403);
        assertThat(OidcClient.json(status.body()).path("code").asString()).isEqualTo("classroom-staff-only");
        assertThat(start.statusCode()).isEqualTo(403);
        assertThat(browser.get(GRANT).statusCode()).isEqualTo(401);
    }

    @Test
    void aPersonalGoogleAccountIsRefusedWithTheWorkspaceHint() {
        Teacher teacher = signedInTeacher();

        String back = connect(teacher, "google-" + UUID.randomUUID(), null);

        assertThat(back).isEqualTo(RETURN + "&classroom=consumer");
        assertThat(state(teacher)).isEqualTo("NOT_CONNECTED");
        assertThat(rows(teacher.id())).isZero();
    }

    @Test
    void theCallbackCompletesOnlyInTheBrowserThatStartedTheConsent() {
        Teacher teacher = signedInTeacher();
        String url = start(teacher);
        google.nextUser("google-" + UUID.randomUUID(), teacher.email(), true, DOMAIN);
        URI callback = google.authorize(url);

        Browser attacker = browsers.open();
        HttpResponse<String> foreign = attacker.get(callback.getRawPath() + "?" + callback.getRawQuery(), forwarded());

        assertThat(foreign.statusCode()).isEqualTo(302);
        assertThat(Browser.location(foreign)).isEqualTo("http://localhost:8088/me/profile?classroom=expired");
        assertThat(rows(teacher.id())).isZero();
        // a state that is not this session's is refused too, and the real consent still completes afterwards
        HttpResponse<String> wrongState = teacher.browser().get("/auth/google/classroom/callback?state=x&code=y",
                forwarded());
        assertThat(Browser.location(wrongState)).endsWith("classroom=expired");
        HttpResponse<String> own = teacher.browser().get(callback.getRawPath() + "?" + callback.getRawQuery(),
                forwarded());
        assertThat(Browser.location(own)).endsWith("classroom=connected");
        // a replay of the same callback finds no consent
        HttpResponse<String> replay = teacher.browser().get(callback.getRawPath() + "?" + callback.getRawQuery(),
                forwarded());
        assertThat(Browser.location(replay)).endsWith("classroom=expired");
    }

    @Test
    void disconnectingRevokesTheGrantAtGoogle() {
        Teacher teacher = signedInTeacher();
        connect(teacher, "google-" + UUID.randomUUID(), DOMAIN);
        String refreshToken = storedRefreshToken(teacher.id());
        assertThat(tokenFor(teacher.id(), coreToken()).statusCode()).isEqualTo(200);

        HttpResponse<String> disconnected = teacher.browser().json("DELETE", GRANT, null, bearer(teacher.token()));

        assertThat(disconnected.statusCode()).as(disconnected.body()).isEqualTo(200);
        assertThat(OidcClient.json(disconnected.body()).path("revokedAtGoogle").asBoolean()).isTrue();
        assertThat(rows(teacher.id())).isZero();
        assertThat(state(teacher)).isEqualTo("NOT_CONNECTED");
        assertThat(tokenFor(teacher.id(), coreToken()).statusCode()).isEqualTo(409);
        assertThat(refreshAtMock(refreshToken)).as("the mock no longer accepts the revoked token").isEqualTo(400);
        // repeating is harmless
        assertThat(teacher.browser().json("DELETE", GRANT, null, bearer(teacher.token())).statusCode()).isEqualTo(200);
    }

    @Test
    void signingOutEverywhereEndsTheGrant() {
        Teacher teacher = signedInTeacher();
        connect(teacher, "google-" + UUID.randomUUID(), DOMAIN);
        String refreshToken = storedRefreshToken(teacher.id());

        HttpResponse<String> revoked = teacher.browser().json("POST", "/auth/api/account/sessions/revoke-others", null,
                bearer(teacher.token()));

        assertThat(revoked.statusCode()).isEqualTo(200);
        assertThat(rows(teacher.id())).isZero();
        assertThat(refreshAtMock(refreshToken)).isEqualTo(400);
    }

    @Test
    void aGrantRevokedAtGoogleAsksTheTeacherToReconnect() {
        Teacher teacher = signedInTeacher();
        connect(teacher, "google-" + UUID.randomUUID(), DOMAIN);
        revokeAtMock(storedRefreshToken(teacher.id()));

        HttpResponse<String> token = tokenFor(teacher.id(), coreToken());

        assertThat(token.statusCode()).as(token.body()).isEqualTo(409);
        assertThat(OidcClient.json(token.body()).path("code").asString()).isEqualTo("classroom-reconnect");
        assertThat(state(teacher)).isEqualTo("RECONNECT");

        // connecting again repairs it
        assertThat(connect(teacher, "google-" + UUID.randomUUID(), DOMAIN)).endsWith("classroom=connected");
        assertThat(state(teacher)).isEqualTo("CONNECTED");
        assertThat(tokenFor(teacher.id(), coreToken()).statusCode()).isEqualTo(200);
    }

    // ---------------------------------------------------------------- helpers

    private record Teacher(UUID id, String email, String token, Browser browser) {
    }

    private Teacher signedInTeacher() {
        Browser browser = browsers.open();
        TestAccounts.Created created = accounts.create("TEACHER");
        String email = TestAccounts.email(DOMAIN);
        jdbc.sql("UPDATE account SET email = ? WHERE id = ?").params(email, created.id()).update();
        String token = OidcClient.signIn(browser, created.username(), TestAccounts.PASSWORD).accessToken();
        return new Teacher(created.id(), email, token, browser);
    }

    private String start(Teacher teacher) {
        HttpResponse<String> started = teacher.browser().json("POST", GRANT + "/start",
                "{\"returnTo\":\"" + RETURN + "\"}", bearer(teacher.token()));
        assertThat(started.statusCode()).as(started.body()).isEqualTo(200);
        String url = OidcClient.json(started.body()).path("authorizationUrl").asString();
        Map<String, String> query = Browser.query(url);
        assertThat(query).containsEntry("redirect_uri", "http://localhost:8088/auth/google/classroom/callback")
                .containsEntry("access_type", "offline").containsEntry("hd", DOMAIN)
                .containsEntry("login_hint", teacher.email());
        return url;
    }

    /** The whole consent; returns where the browser is sent back to. */
    private String connect(Teacher teacher, String subject, String hostedDomain) {
        String url = start(teacher);
        google.nextUser(subject, teacher.email(), true, hostedDomain);
        URI callback = google.authorize(url);
        assertThat(callback.toString()).startsWith("http://localhost:8088/auth/google/classroom/callback?");
        HttpResponse<String> back = teacher.browser().get(callback.getRawPath() + "?" + callback.getRawQuery(),
                forwarded());
        assertThat(back.statusCode()).as(back.body()).isEqualTo(302);
        return Browser.location(back);
    }

    private String state(Teacher teacher) {
        HttpResponse<String> status = teacher.browser().get(GRANT, bearer(teacher.token()));
        assertThat(status.statusCode()).as(status.body()).isEqualTo(200);
        return OidcClient.json(status.body()).path("state").asString();
    }

    private String storedRefreshToken(UUID accountId) {
        record Row(String keyId, byte[] token) {
        }
        Row row = jdbc.sql("SELECT key_id, refresh_token FROM google_classroom_grant WHERE account_id = ?")
                .param(accountId).query((rs, n) -> new Row(rs.getString(1), rs.getBytes(2))).single();
        return cipher.open(accountId, row.keyId(), row.token()).orElseThrow();
    }

    private long rows(UUID accountId) {
        return jdbc.sql("SELECT count(*) FROM google_classroom_grant WHERE account_id = ?").param(accountId)
                .query(Long.class).single();
    }

    private HttpResponse<String> tokenFor(UUID accountId, String serviceToken) {
        return browsers.open().json("POST", TOKEN, body(accountId), bearer(serviceToken));
    }

    private String coreToken() {
        return OidcClient.serviceToken(browsers.open(), "rozklad-core", AuthIntegrationTest.CORE_SECRET, null);
    }

    private int refreshAtMock(String refreshToken) {
        return postToMock(googleServer.tokenEndpointUrl(GoogleMock.ISSUER_ID).toString(),
                "grant_type=refresh_token&refresh_token=" + java.net.URLEncoder.encode(refreshToken,
                        StandardCharsets.UTF_8));
    }

    private void revokeAtMock(String refreshToken) {
        assertThat(postToMock(googleServer.revocationEndpointUrl(GoogleMock.ISSUER_ID).toString(),
                "token_type_hint=refresh_token&token=" + java.net.URLEncoder.encode(refreshToken,
                        StandardCharsets.UTF_8))).isEqualTo(200);
    }

    private static int postToMock(String url, String form) {
        String basic = Base64.getEncoder().encodeToString((GoogleMock.CLIENT_ID + ":" + GoogleMock.CLIENT_SECRET)
                .getBytes(StandardCharsets.UTF_8));
        try (HttpClient http = HttpClient.newHttpClient()) {
            return http.send(HttpRequest.newBuilder(URI.create(url))
                    .header("Content-Type", "application/x-www-form-urlencoded")
                    .header("Authorization", "Basic " + basic)
                    .POST(HttpRequest.BodyPublishers.ofString(form)).build(),
                    HttpResponse.BodyHandlers.discarding()).statusCode();
        } catch (java.io.IOException failed) {
            throw new IllegalStateException(failed);
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException(interrupted);
        }
    }

    private static String body(UUID accountId) {
        return "{\"accountId\":\"" + accountId + "\"}";
    }

    private static String[] bearer(String token) {
        return new String[] {"Authorization", "Bearer " + token, "Accept", "application/json"};
    }

    private static String[] forwarded() {
        return new String[] {"X-Forwarded-Host", "localhost:8088", "X-Forwarded-Port", "8088",
                "X-Forwarded-Proto", "http", "Accept", "text/html"};
    }

    private static JsonNode sharedFixture(String name) {
        String relative = "testdata/contracts/auth/" + name;
        java.nio.file.Path dir = java.nio.file.Path.of("").toAbsolutePath();
        while (dir != null && !java.nio.file.Files.exists(dir.resolve(relative))) {
            dir = dir.getParent();
        }
        if (dir == null) {
            throw new IllegalStateException(relative + " not found above the working directory");
        }
        try {
            return OidcClient.json(java.nio.file.Files.readString(dir.resolve(relative), StandardCharsets.UTF_8));
        } catch (java.io.IOException e) {
            throw new IllegalStateException(e);
        }
    }
}
