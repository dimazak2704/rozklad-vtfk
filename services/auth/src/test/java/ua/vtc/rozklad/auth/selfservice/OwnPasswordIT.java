package ua.vtc.rozklad.auth.selfservice;

import static org.assertj.core.api.Assertions.assertThat;

import java.net.http.HttpResponse;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.simple.JdbcClient;
import tools.jackson.databind.JsonNode;
import ua.vtc.rozklad.auth.login.LoginAttempts;
import ua.vtc.rozklad.auth.support.AuthIntegrationTest;
import ua.vtc.rozklad.auth.support.Browser;
import ua.vtc.rozklad.auth.support.Browsers;
import ua.vtc.rozklad.auth.support.OidcClient;
import ua.vtc.rozklad.auth.support.TestAccounts;

/**
 * Changing one's own password over real HTTP with the SPA's token: the session of this browser stays, the other
 * devices can no longer renew, the old password stops working, and wrong guesses lock like sign-ins do.
 */
@AuthIntegrationTest
class OwnPasswordIT {

    private static final String PATH = "/auth/api/account/password";
    private static final String NEW = "Brand-New-Password-7";
    /** Own networks per test: the failures here never meet the lockout keys of other ITs. */
    private static final AtomicInteger NETWORK = new AtomicInteger(10);

    @Autowired
    private Browsers browsers;

    @Autowired
    private TestAccounts accounts;

    @Autowired
    private JdbcClient jdbc;

    @Test
    void theNewPasswordWorksTheOldOneNotAndOnlyThisBrowserStaysSignedIn() {
        TestAccounts.Created teacher = accounts.teacher();
        String ip = ip();
        Browser here = browsers.open(ip);
        String token = OidcClient.signIn(here, teacher.username(), TestAccounts.PASSWORD).accessToken();
        Browser phone = browsers.open(ip);
        OidcClient.signIn(phone, teacher.username(), TestAccounts.PASSWORD);

        String sessionCookie = here.cookie("RZ_AUTH").orElseThrow().getValue();
        HttpResponse<String> status = here.get(PATH, "Authorization", "Bearer " + token);
        assertThat(status.statusCode()).isEqualTo(200);
        assertThat(OidcClient.json(status.body()).path("status").asString()).isEqualTo("CHANGEABLE");

        HttpResponse<String> changed = change(here, token, TestAccounts.PASSWORD, NEW);
        assertThat(changed.statusCode()).as(changed.body()).isEqualTo(204);
        // the bearer API authenticates the request only: the sign-in session keeps its id (no session fixation
        // rotation), otherwise the service would see an id not yet in the database and end this session too
        assertThat(Browser.setCookies(status)).noneMatch(cookie -> cookie.startsWith("RZ_AUTH="));
        assertThat(Browser.setCookies(changed)).noneMatch(cookie -> cookie.startsWith("RZ_AUTH="));
        assertThat(here.cookie("RZ_AUTH").orElseThrow().getValue()).isEqualTo(sessionCookie);

        assertThat(silentRenew(here)).contains("code=");
        assertThat(silentRenew(phone)).contains("error=login_required");
        Browser fresh = browsers.open(ip);
        assertThat(Browser.location(fresh.signIn(teacher.username(), TestAccounts.PASSWORD))).contains("error");
        OidcClient.signIn(browsers.open(ip), teacher.username(), NEW);
    }

    @Test
    void aWrongCurrentPasswordIs422AndRepeatedGuessesLockLikeSignIns() {
        TestAccounts.Created teacher = accounts.teacher();
        String ip = ip();
        Browser browser = browsers.open(ip);
        String token = OidcClient.signIn(browser, teacher.username(), TestAccounts.PASSWORD).accessToken();

        HttpResponse<String> wrong = change(browser, token, "Not-My-Password-1", NEW);
        assertThat(wrong.statusCode()).isEqualTo(422);
        JsonNode problem = OidcClient.json(wrong.body());
        assertThat(problem.path("type").asString()).isEqualTo("urn:rozklad:auth:current-password-wrong");
        assertThat(problem.path("code").asString()).isEqualTo("current-password-wrong");

        // app.auth.lockout.max-failures=3 in the ITs: the third failure locks the identifier from this network
        change(browser, token, "Not-My-Password-2", NEW);
        change(browser, token, "Not-My-Password-3", NEW);
        HttpResponse<String> locked = change(browser, token, TestAccounts.PASSWORD, NEW);
        assertThat(locked.statusCode()).isEqualTo(429);
        assertThat(OidcClient.json(locked.body()).path("code").asString()).isEqualTo("too-many-attempts");
        // the same lock covers the sign-in page from this network
        Browser other = browsers.open(ip);
        assertThat(Browser.location(other.signIn(teacher.username(), TestAccounts.PASSWORD)))
                .isEqualTo("/auth/login?error=throttled");
    }

    /** Somebody else on the college NAT fails the teacher's username on the sign-in page: her change still works. */
    @Test
    void otherPeoplesFailedSignInsDoNotBlockTheChangeInTheSignedInBrowser() {
        TestAccounts.Created teacher = accounts.teacher();
        String ip = ip();
        Browser own = browsers.open(ip);
        String token = OidcClient.signIn(own, teacher.username(), TestAccounts.PASSWORD).accessToken();
        failSignIns(ip, teacher.username(), 3);
        assertThat(Browser.location(browsers.open(ip).signIn(teacher.username(), TestAccounts.PASSWORD)))
                .as("the sign-in page is locked for this network").isEqualTo("/auth/login?error=throttled");

        HttpResponse<String> changed = change(own, token, TestAccounts.PASSWORD, NEW);

        assertThat(changed.statusCode()).as(changed.body()).isEqualTo(204);
    }

    /** A token without the account's sign-in session (a stolen one) gets no guesses beyond the sign-in page's. */
    @Test
    void aTokenWithoutTheSignInSessionSharesTheBudgetOfTheSignInPage() {
        TestAccounts.Created teacher = accounts.teacher();
        String token = OidcClient.signIn(browsers.open(ip()), teacher.username(), TestAccounts.PASSWORD).accessToken();
        String thiefIp = ip();
        failSignIns(thiefIp, teacher.username(), 3);

        assertThat(change(browsers.open(thiefIp), token, TestAccounts.PASSWORD, NEW).statusCode()).isEqualTo(429);

        // somebody else's session in the same browser proves nothing
        TestAccounts.Created student = accounts.teacher();
        Browser foreign = browsers.open(ip());
        OidcClient.signIn(foreign, student.username(), TestAccounts.PASSWORD);
        foreign.forwardedFor(thiefIp);
        assertThat(change(foreign, token, TestAccounts.PASSWORD, NEW).statusCode()).isEqualTo(429);
    }

    /** The username and the e-mail share the count over all networks and one gate row, on both doors. */
    @Test
    void failuresUnderTheEmailCountAndBothDoorsPassOneGate() {
        TestAccounts.Created teacher = accounts.teacher();
        String token = OidcClient.signIn(browsers.open(ip()), teacher.username(), TestAccounts.PASSWORD).accessToken();
        // app.auth.lockout.slowdown-failures=8 in the ITs; two per network, so no network is locked
        for (int i = 0; i < 4; i++) {
            failSignIns(ip(), teacher.email(), 2);
        }
        byte[] gate = LoginAttempts.gateKey(LoginAttempts.hash(teacher.username()), teacher.id());
        assertThat(gateRows(gate)).isZero();

        assertThat(change(browsers.open(ip()), token, "Not-My-Password-1", NEW).statusCode()).isEqualTo(422);

        assertThat(gateRows(gate)).isEqualTo(1);
    }

    /** Guesses of the current password are counted for the account: another network or browser is no new budget. */
    @Test
    void wrongCurrentPasswordsLockTheChangeFromEveryNetwork() {
        TestAccounts.Created teacher = accounts.teacher();
        Browser own = browsers.open(ip());
        String token = OidcClient.signIn(own, teacher.username(), TestAccounts.PASSWORD).accessToken();
        for (int i = 0; i < 3; i++) {
            assertThat(change(browsers.open(ip()), token, "Not-My-Password-" + i, NEW).statusCode()).isEqualTo(422);
        }

        assertThat(change(browsers.open(ip()), token, TestAccounts.PASSWORD, NEW).statusCode()).isEqualTo(429);
        assertThat(change(own, token, TestAccounts.PASSWORD, NEW).statusCode()).isEqualTo(429);

        // the last failure was 61 s ago: the base delay of 60 s is over, and a success starts a new count
        jdbc.sql("UPDATE login_attempt SET occurred_at = occurred_at - interval '61 seconds' WHERE account_id = ?")
                .param(teacher.id()).update();
        assertThat(change(own, token, TestAccounts.PASSWORD, NEW).statusCode()).isEqualTo(204);
        assertThat(change(own, token, "Not-My-Password-4", TestAccounts.PASSWORD).statusCode()).isEqualTo(422);
        assertThat(change(own, token, NEW, "Brand-New-Password-8").statusCode()).isEqualTo(204);
    }

    @Test
    void aPolicyViolationNamesTheReason() {
        TestAccounts.Created teacher = accounts.teacher();
        Browser browser = browsers.open(ip());
        String token = OidcClient.signIn(browser, teacher.username(), TestAccounts.PASSWORD).accessToken();

        HttpResponse<String> response = change(browser, token, TestAccounts.PASSWORD, "short-1");

        assertThat(response.statusCode()).isEqualTo(400);
        JsonNode problem = OidcClient.json(response.body());
        assertThat(problem.path("code").asString()).isEqualTo("password-rejected");
        assertThat(problem.path("reason").asString()).isEqualTo("too-short");
    }

    @Test
    void withoutATokenOrWithAServiceTokenNothingChanges() {
        Browser browser = browsers.open(ip());
        assertThat(change(browser, null, TestAccounts.PASSWORD, NEW).statusCode()).isEqualTo(401);

        String service = OidcClient.serviceToken(browser, "rozklad-notification",
                AuthIntegrationTest.NOTIFICATION_SECRET, null);
        assertThat(change(browser, service, TestAccounts.PASSWORD, NEW).statusCode()).isEqualTo(403);
    }

    private void failSignIns(String ip, String identifier, int times) {
        Browser stranger = browsers.open(ip);
        for (int i = 0; i < times; i++) {
            assertThat(Browser.location(stranger.signIn(identifier, "wrong-" + i))).isEqualTo("/auth/login?error");
        }
    }

    private long gateRows(byte[] key) {
        return jdbc.sql("SELECT count(*) FROM login_gate WHERE identifier_hash = ?").param(key).query(Long.class)
                .single();
    }

    private static HttpResponse<String> change(Browser browser, String token, String current, String next) {
        String body = "{\"currentPassword\":\"" + current + "\",\"newPassword\":\"" + next + "\"}";
        return token == null ? browser.json("POST", PATH, body)
                : browser.json("POST", PATH, body, "Authorization", "Bearer " + token);
    }

    private static String silentRenew(Browser browser) {
        return Browser.location(browser.get(OidcClient.authorizeUrl(OidcClient.verifier(), "r", "prompt=none"),
                "Accept", "text/html"));
    }

    private static String ip() {
        return "198.51." + NETWORK.incrementAndGet() + ".7";
    }
}
