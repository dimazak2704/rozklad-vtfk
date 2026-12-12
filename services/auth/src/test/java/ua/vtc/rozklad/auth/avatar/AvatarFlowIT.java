package ua.vtc.rozklad.auth.avatar;

import static org.assertj.core.api.Assertions.assertThat;

import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.net.URI;
import java.net.http.HttpResponse;
import java.util.Map;
import java.util.UUID;
import javax.imageio.ImageIO;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.annotation.Import;
import org.springframework.test.context.TestPropertySource;
import tools.jackson.databind.JsonNode;
import ua.vtc.rozklad.auth.support.AuthIntegrationTest;
import ua.vtc.rozklad.auth.support.Browser;
import ua.vtc.rozklad.auth.support.Browsers;
import ua.vtc.rozklad.auth.support.GoogleMock;
import ua.vtc.rozklad.auth.support.OidcClient;
import ua.vtc.rozklad.auth.support.PictureServer;
import ua.vtc.rozklad.auth.support.TestAccounts;

/**
 * The avatar end to end: a Google sign-in (mock provider) whose ID token names a picture on the stand-in picture
 * host; auth fetches, re-encodes and serves it under a signed version-keyed URL; core sees the version through the
 * internal accounts API; the owner hides and removes it. Nothing here talks to Google or uses real credentials.
 */
@AuthIntegrationTest
@Import(GoogleMock.class)
@TestPropertySource(properties = {
        "app.auth.google.client-id=" + GoogleMock.CLIENT_ID,
        "app.auth.google.client-secret=" + GoogleMock.CLIENT_SECRET,
        "app.auth.google.mock=true",
        "app.auth.avatars.url-key=test-avatar-url-key",
        "app.auth.avatars.allowed-hosts=127.0.0.1",
        "app.auth.avatars.require-https=false"})
class AvatarFlowIT {

    private static PictureServer pictures;

    @Autowired
    private Browsers browsers;

    @Autowired
    private TestAccounts accounts;

    @Autowired
    private GoogleMock.Users google;

    @BeforeAll
    static void startPictures() {
        pictures = PictureServer.start();
    }

    @AfterAll
    static void stopPictures() {
        pictures.close();
    }

    @Test
    void aGooglePictureBecomesASignedAvatarThatTheOwnerCanHideAndRemove() throws IOException {
        TestAccounts.Created teacher = accounts.grant("TEACHER", TestAccounts.email("vtc.vn.ua"));
        String path = "/a/" + UUID.randomUUID() + "=s96-c";
        String sized = path.replace("=s96-c", "=s256-c");
        pictures.reply(sized, PictureServer.Reply.image(
                AvatarImagesTest.withExifCommentAndTrailer(PictureServer.jpeg(640, 480))));
        Browser browser = browsers.open();

        String token = signInWithGoogle(browser, teacher, pictures.url(path));

        // auth asked for the stored size, not the 96 px of the claim
        assertThat(pictures.hits(sized)).isEqualTo(1);
        JsonNode own = json(browser.get("/auth/api/account/avatar", bearer(token)));
        assertThat(own.path("hasPhoto").asBoolean()).isTrue();
        assertThat(own.path("hidden").asBoolean()).isFalse();
        long version = own.path("version").asLong();
        assertThat(version).isEqualTo(1);
        String url = own.path("url").asString();
        assertThat(url).startsWith("/auth/avatars/" + teacher.id() + "?v=1&sig=");

        // the signed URL needs no token and no cookie
        HttpResponse<byte[]> image = browsers.open().getBytes(url);
        assertThat(image.statusCode()).isEqualTo(200);
        assertThat(image.headers().firstValue("Content-Type")).hasValue("image/jpeg");
        assertThat(image.headers().firstValue("Cache-Control")).hasValue("max-age=86400, private");
        assertThat(image.headers().firstValue("X-Content-Type-Options")).hasValue("nosniff");
        assertThat(image.headers().allValues("Set-Cookie")).isEmpty();
        BufferedImage decoded = ImageIO.read(new ByteArrayInputStream(image.body()));
        assertThat(decoded.getWidth()).isEqualTo(256);
        assertThat(decoded.getHeight()).isEqualTo(256);
        assertThat(new String(image.body(), java.nio.charset.StandardCharsets.ISO_8859_1))
                .doesNotContain("Exif").doesNotContain("SECRET");

        // a tampered signature, another version, another account: the same empty 404
        String signature = Browser.query(url).get("sig");
        String tampered = url.substring(0, url.length() - 1) + (url.endsWith("A") ? "B" : "A");
        assertThat(browsers.open().getBytes(tampered).statusCode()).isEqualTo(404);
        assertThat(browsers.open().getBytes("/auth/avatars/" + teacher.id() + "?v=2&sig=" + signature).statusCode())
                .isEqualTo(404);
        assertThat(browsers.open().getBytes("/auth/avatars/" + UUID.randomUUID() + "?v=1&sig=" + signature)
                .statusCode()).isEqualTo(404);
        assertThat(browsers.open().getBytes("/auth/avatars/not-a-uuid?v=1&sig=" + signature).statusCode())
                .isEqualTo(404);
        assertThat(browsers.open().getBytes("/auth/avatars/" + teacher.id()).statusCode()).isEqualTo(404);

        // core reads the version through the internal API
        JsonNode internal = internalAccount(teacher.id());
        assertThat(internal.path("avatarVersion").asLong()).isEqualTo(1);
        assertThat(internal.path("avatarHidden").asBoolean()).isFalse();

        // the same picture at the next sign-in is not fetched again
        signInWithGoogle(browsers.open(), teacher, pictures.url(path));
        assertThat(pictures.hits(sized)).isEqualTo(1);

        // hiding needs the current version
        HttpResponse<String> stale = browser.json("PUT", "/auth/api/account/avatar/visibility",
                "{\"hidden\":true,\"version\":0}", bearer(token));
        assertThat(stale.statusCode()).isEqualTo(409);
        assertThat(json(stale).path("code").asString()).isEqualTo("avatar-version-conflict");
        assertThat(json(stale).path("type").asString()).isEqualTo("urn:rozklad:auth:avatar-version-conflict");
        HttpResponse<String> missing = browser.json("PUT", "/auth/api/account/avatar/visibility",
                "{\"hidden\":true}", bearer(token));
        assertThat(missing.statusCode()).isEqualTo(400);
        assertThat(json(missing).path("code").asString()).isEqualTo("version-required");

        HttpResponse<String> hidden = browser.json("PUT", "/auth/api/account/avatar/visibility",
                "{\"hidden\":true,\"version\":1}", bearer(token));
        assertThat(hidden.statusCode()).as(hidden.body()).isEqualTo(200);
        assertThat(json(hidden).path("hidden").asBoolean()).isTrue();
        assertThat(json(hidden).path("version").asLong()).isEqualTo(2);
        assertThat(json(hidden).path("url").isNull()).isTrue();
        assertThat(browsers.open().getBytes(url).statusCode()).isEqualTo(404);
        assertThat(internalAccount(teacher.id()).path("avatarHidden").asBoolean()).isTrue();

        HttpResponse<String> shown = browser.json("PUT", "/auth/api/account/avatar/visibility",
                "{\"hidden\":false,\"version\":2}", bearer(token));
        String shownUrl = json(shown).path("url").asString();
        assertThat(shownUrl).contains("?v=3&sig=");
        assertThat(browsers.open().getBytes(shownUrl).statusCode()).isEqualTo(200);

        // removing the photo is idempotent and ends the URL
        HttpResponse<String> removed = browser.json("DELETE", "/auth/api/account/avatar", null, bearer(token));
        assertThat(removed.statusCode()).isEqualTo(200);
        assertThat(json(removed).path("hasPhoto").asBoolean()).isFalse();
        assertThat(browsers.open().getBytes(shownUrl).statusCode()).isEqualTo(404);
        assertThat(browser.json("DELETE", "/auth/api/account/avatar", null, bearer(token)).statusCode())
                .isEqualTo(200);
        assertThat(internalAccount(teacher.id()).path("avatarVersion").isNull()).isTrue();
    }

    @Test
    void aSilhouetteOrAPictureFromAnotherHostStoresNothingAndSignInStillWorks() {
        TestAccounts.Created teacher = accounts.grant("TEACHER", TestAccounts.email("vtc.vn.ua"));
        Browser browser = browsers.open();

        String token = signInWithGoogle(browser, teacher, "https://evil.example/a/photo=s96-c");
        assertThat(json(browser.get("/auth/api/account/avatar", bearer(token))).path("hasPhoto").asBoolean())
                .isFalse();

        signInWithGoogle(browsers.open(), teacher, pictures.url("/a/default-user=s96-c"));
        assertThat(pictures.hits("/a/default-user=s96-c") + pictures.hits("/a/default-user=s256-c")).isZero();
        JsonNode own = json(browser.get("/auth/api/account/avatar", bearer(token)));
        assertThat(own.path("hasPhoto").asBoolean()).isFalse();
        assertThat(own.path("version").asLong()).isZero();
    }

    @Test
    void aStudentManagesTheirOwnPhotoButNotAPassword() {
        TestAccounts.Created student = accounts.create("STUDENT");
        Browser browser = browsers.open();
        String token = OidcClient.signIn(browser, student.username(), TestAccounts.PASSWORD).accessToken();

        HttpResponse<String> own = browser.get("/auth/api/account/avatar", bearer(token));
        assertThat(own.statusCode()).isEqualTo(200);
        HttpResponse<String> hide = browser.json("PUT", "/auth/api/account/avatar/visibility",
                "{\"hidden\":true,\"version\":0}", bearer(token));
        assertThat(hide.statusCode()).as(hide.body()).isEqualTo(200);
        assertThat(json(hide).path("hidden").asBoolean()).isTrue();
        assertThat(json(hide).path("version").asLong()).isEqualTo(1);

        HttpResponse<String> password = browser.get("/auth/api/account/password", bearer(token));
        assertThat(password.statusCode()).isEqualTo(403);
        assertThat(json(password).path("code").asString()).isEqualTo("student-google-only");
    }

    @Test
    void withoutATokenOrWithAServiceTokenTheOwnAvatarIsClosed() {
        Browser browser = browsers.open();
        assertThat(browser.get("/auth/api/account/avatar").statusCode()).isEqualTo(401);
        String service = OidcClient.serviceToken(browser, "rozklad-notification",
                AuthIntegrationTest.NOTIFICATION_SECRET, null);
        assertThat(browser.get("/auth/api/account/avatar", bearer(service)).statusCode()).isEqualTo(403);
        assertThat(browser.json("DELETE", "/auth/api/account/avatar", null, bearer(service)).statusCode())
                .isEqualTo(403);
    }

    private String signInWithGoogle(Browser browser, TestAccounts.Created account, String picture) {
        String verifier = OidcClient.verifier();
        browser.get(OidcClient.authorizeUrl(verifier, "g1", null), "Accept", "text/html");
        google.nextUser("google-" + account.id(), account.email(), true, null, picture);
        HttpResponse<String> start = browser.get("/auth/oauth2/authorization/google");
        assertThat(start.statusCode()).isEqualTo(302);
        URI back = google.authorize(Browser.location(start));
        HttpResponse<String> returned = browser.get(back.getRawPath() + "?" + back.getRawQuery(),
                "X-Forwarded-Host", "localhost:8088", "X-Forwarded-Port", "8088", "X-Forwarded-Proto", "http",
                "Accept", "text/html");
        assertThat(returned.statusCode()).as(returned.body()).isEqualTo(302);
        HttpResponse<String> callback = browser.follow(returned);
        Map<String, String> params = Browser.query(Browser.location(callback));
        assertThat(params).containsKey("code");
        return OidcClient.exchange(browser, params.get("code"), verifier).accessToken();
    }

    private JsonNode internalAccount(UUID id) {
        Browser core = browsers.open();
        String token = OidcClient.serviceToken(core, "rozklad-core", AuthIntegrationTest.CORE_SECRET,
                "accounts.manage");
        HttpResponse<String> response = core.get("/auth/internal/accounts?ids=" + id, bearer(token));
        assertThat(response.statusCode()).isEqualTo(200);
        return OidcClient.json(response.body()).get(0);
    }

    private static String[] bearer(String token) {
        return new String[] {"Authorization", "Bearer " + token};
    }

    private static JsonNode json(HttpResponse<String> response) {
        return OidcClient.json(response.body());
    }
}
