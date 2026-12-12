package ua.vtc.rozklad.auth.selfservice;

import static org.assertj.core.api.Assertions.assertThat;

import java.net.http.HttpResponse;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import tools.jackson.databind.JsonNode;
import ua.vtc.rozklad.auth.support.AuthIntegrationTest;
import ua.vtc.rozklad.auth.support.Browser;
import ua.vtc.rozklad.auth.support.Browsers;
import ua.vtc.rozklad.auth.support.OidcClient;
import ua.vtc.rozklad.auth.support.TestAccounts;

/**
 * «Активні сеанси» over real HTTP: two browsers of one person, the list with the current one first and described by
 * its browser, system and network, ending one session or all others (the caller keeps its own), refusals, and the
 * recent sign-ins. The session id (the cookie secret) never appears in a response.
 */
@AuthIntegrationTest
class OwnSessionsIT {

    private static final String SESSIONS = "/auth/api/account/sessions";
    private static final String LAPTOP = "Mozilla/5.0 (Macintosh; Intel Mac OS X 14.6; rv:133.0) Gecko/20100101 "
            + "Firefox/133.0";
    private static final String PHONE = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like "
            + "Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";
    private static final AtomicInteger NETWORK = new AtomicInteger(40);

    @Autowired
    private Browsers browsers;

    @Autowired
    private TestAccounts accounts;

    @Test
    void theListShowsBothBrowsersAndRevokeOthersKeepsTheCaller() {
        TestAccounts.Created teacher = accounts.teacher();
        String ip = ip();
        Browser laptop = browsers.open(ip);
        laptop.userAgent(LAPTOP);
        String token = OidcClient.signIn(laptop, teacher.username(), TestAccounts.PASSWORD).accessToken();
        Browser phone = browsers.open(ip);
        phone.userAgent(PHONE);
        OidcClient.signIn(phone, teacher.username(), TestAccounts.PASSWORD);

        HttpResponse<String> listed = laptop.get(SESSIONS, bearer(token));
        assertThat(listed.statusCode()).isEqualTo(200);
        assertThat(listed.body()).doesNotContain(laptop.cookie("RZ_AUTH").orElseThrow().getValue())
                .doesNotContain(phone.cookie("RZ_AUTH").orElseThrow().getValue());
        JsonNode body = OidcClient.json(listed.body());
        assertThat(body.path("accessTokenTtlSeconds").asLong()).isEqualTo(900);
        JsonNode sessions = body.path("sessions");
        assertThat(sessions.size()).isEqualTo(2);
        JsonNode first = sessions.get(0);
        assertThat(first.path("current").asBoolean()).isTrue();
        assertThat(first.path("browser").asString()).isEqualTo("Firefox");
        assertThat(first.path("os").asString()).isEqualTo("macOS");
        assertThat(first.path("method").asString()).isEqualTo("PASSWORD");
        assertThat(first.path("network").asString()).isEqualTo(ip.substring(0, ip.lastIndexOf('.')) + ".0/24");
        assertThat(first.path("signedInAt").isMissingNode()).isFalse();
        assertThat(first.path("expiresAt").isMissingNode()).isFalse();
        JsonNode second = sessions.get(1);
        assertThat(second.path("current").asBoolean()).isFalse();
        assertThat(second.path("browser").asString()).isEqualTo("Chrome");
        assertThat(second.path("os").asString()).isEqualTo("Android");

        HttpResponse<String> revoked = laptop.json("POST", SESSIONS + "/revoke-others", null, bearer(token));
        assertThat(revoked.statusCode()).as(revoked.body()).isEqualTo(200);
        assertThat(OidcClient.json(revoked.body()).path("revoked").asInt()).isEqualTo(1);
        assertThat(OidcClient.json(revoked.body()).path("accessTokenTtlSeconds").asLong()).isEqualTo(900);

        assertThat(silentRenew(laptop)).contains("code=");
        assertThat(silentRenew(phone)).contains("error=login_required");
        JsonNode after = OidcClient.json(laptop.get(SESSIONS, bearer(token)).body()).path("sessions");
        assertThat(after.size()).isEqualTo(1);
        assertThat(after.get(0).path("current").asBoolean()).isTrue();
    }

    @Test
    void oneOtherSessionEndsTheCurrentOneAndForeignOnesAreRefused() {
        TestAccounts.Created teacher = accounts.teacher();
        String ip = ip();
        Browser laptop = browsers.open(ip);
        String token = OidcClient.signIn(laptop, teacher.username(), TestAccounts.PASSWORD).accessToken();
        Browser phone = browsers.open(ip);
        String phoneToken = OidcClient.signIn(phone, teacher.username(), TestAccounts.PASSWORD).accessToken();
        TestAccounts.Created other = accounts.teacher();
        Browser stranger = browsers.open(ip);
        String strangerToken = OidcClient.signIn(stranger, other.username(), TestAccounts.PASSWORD).accessToken();

        JsonNode sessions = OidcClient.json(laptop.get(SESSIONS, bearer(token)).body()).path("sessions");
        String current = sessions.get(0).path("id").asString();
        String phoneSession = sessions.get(1).path("id").asString();

        HttpResponse<String> self = laptop.json("DELETE", SESSIONS + "/" + current, null, bearer(token));
        assertThat(self.statusCode()).isEqualTo(409);
        assertThat(OidcClient.json(self.body()).path("code").asString()).isEqualTo("session-current");

        HttpResponse<String> foreign = stranger.json("DELETE", SESSIONS + "/" + phoneSession, null,
                bearer(strangerToken));
        assertThat(foreign.statusCode()).isEqualTo(404);
        assertThat(OidcClient.json(foreign.body()).path("code").asString()).isEqualTo("session-not-found");
        assertThat(silentRenew(phone)).contains("code=");
        assertThat(laptop.json("DELETE", SESSIONS + "/not-a-uuid", null, bearer(token)).statusCode())
                .isEqualTo(404);
        assertThat(laptop.json("DELETE", SESSIONS + "/" + java.util.UUID.randomUUID(), null, bearer(token))
                .statusCode()).isEqualTo(404);

        // the phone, from its own browser, sees the laptop as the other session
        JsonNode fromPhone = OidcClient.json(phone.get(SESSIONS, bearer(phoneToken)).body()).path("sessions");
        assertThat(fromPhone.get(0).path("id").asString()).isEqualTo(phoneSession);

        assertThat(laptop.json("DELETE", SESSIONS + "/" + phoneSession, null, bearer(token)).statusCode())
                .isEqualTo(204);
        assertThat(silentRenew(phone)).contains("error=login_required");
        assertThat(silentRenew(laptop)).contains("code=");
        assertThat(laptop.json("DELETE", SESSIONS + "/" + phoneSession, null, bearer(token)).statusCode())
                .isEqualTo(404);
        assertThat(silentRenew(stranger)).contains("code=");
    }

    @Test
    void aStudentSeesTheirSessionsAndRecentSignInsWithFailures() {
        TestAccounts.Created student = accounts.create("STUDENT");
        String ip = ip();
        Browser wrong = browsers.open(ip);
        assertThat(Browser.location(wrong.signIn(student.username(), "Not-The-Password-1"))).contains("error");
        Browser browser = browsers.open(ip);
        String token = OidcClient.signIn(browser, student.username(), TestAccounts.PASSWORD).accessToken();

        assertThat(OidcClient.json(browser.get(SESSIONS, bearer(token)).body()).path("sessions").size())
                .isEqualTo(1);
        HttpResponse<String> signIns = browser.get("/auth/api/account/sign-ins", bearer(token));
        assertThat(signIns.statusCode()).isEqualTo(200);
        JsonNode items = OidcClient.json(signIns.body()).path("items");
        assertThat(items.size()).isEqualTo(2);
        assertThat(items.get(0).path("outcome").asString()).isEqualTo("SUCCESS");
        assertThat(items.get(0).path("method").asString()).isEqualTo("PASSWORD");
        assertThat(items.get(1).path("outcome").asString()).isEqualTo("BAD_CREDENTIALS");
        assertThat(items.get(0).path("network").asString()).endsWith(".0/24");
        assertThat(OidcClient.json(browser.get("/auth/api/account/sign-ins?limit=1", bearer(token)).body())
                .path("items").size()).isEqualTo(1);
        assertThat(browser.get("/auth/api/account/sign-ins?limit=abc", bearer(token)).statusCode()).isEqualTo(400);
    }

    @Test
    void withoutATokenOrWithAServiceTokenNothingIsListedOrEnded() {
        Browser browser = browsers.open(ip());
        assertThat(browser.get(SESSIONS).statusCode()).isEqualTo(401);
        assertThat(browser.json("POST", SESSIONS + "/revoke-others", null).statusCode()).isEqualTo(401);
        String service = OidcClient.serviceToken(browser, "rozklad-notification",
                AuthIntegrationTest.NOTIFICATION_SECRET, null);
        assertThat(browser.get(SESSIONS, bearer(service)).statusCode()).isEqualTo(403);
        assertThat(browser.get("/auth/api/account/sign-ins", bearer(service)).statusCode()).isEqualTo(403);
        assertThat(browser.json("POST", SESSIONS + "/revoke-others", null, bearer(service)).statusCode())
                .isEqualTo(403);
    }

    private static String silentRenew(Browser browser) {
        return Browser.location(browser.get(OidcClient.authorizeUrl(OidcClient.verifier(), "r", "prompt=none"),
                "Accept", "text/html"));
    }

    private static String[] bearer(String token) {
        return new String[] {"Authorization", "Bearer " + token};
    }

    private static String ip() {
        return "198.51." + NETWORK.incrementAndGet() + ".9";
    }
}
