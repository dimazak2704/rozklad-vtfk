package ua.vtc.rozklad.core.identity.internal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.client.ExpectedCount.once;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.method;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.queryParam;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.requestTo;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withException;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withServerError;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withSuccess;

import java.io.IOException;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.stream.Collectors;
import java.util.stream.IntStream;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpMethod;
import org.springframework.http.MediaType;
import org.springframework.test.web.client.MockRestServiceServer;
import org.springframework.web.client.RestClient;
import ua.vtc.rozklad.core.identity.AvatarUrls;

/**
 * Signed avatar URLs as core hands them out: the same signature as auth's {@code AvatarSigner} (shared test vector),
 * only visible photos, five minutes of caching per account, batches of 100 ids, and an unreachable auth that costs
 * the page its photos but never fails it.
 */
class AvatarUrlsTest {

    private static final String BASE = "http://auth.test/auth/internal";
    private static final String KEY = "test-avatar-url-key";
    private static final UUID STUDENT = UUID.fromString("a0000000-0000-4000-8000-000000000101");
    private static final UUID HIDDEN = UUID.fromString("a0000000-0000-4000-8000-000000000102");
    private static final UUID NO_PHOTO = UUID.fromString("a0000000-0000-4000-8000-000000000103");
    private static final UUID UNKNOWN = UUID.fromString("a0000000-0000-4000-8000-000000000199");
    /** HMAC-SHA256(KEY, "a0000000-0000-4000-8000-000000000101:3"), base64url; auth's AvatarSignerTest has the same. */
    private static final String VECTOR = "SfZKLUdaodRBEEvtw8cOSv4HhwvMaqxwDGzlGixcjno";

    private MockRestServiceServer server;
    private RestClient client;
    private MutableClock clock;

    @BeforeEach
    void setUp() {
        RestClient.Builder builder = RestClient.builder().baseUrl(BASE);
        server = MockRestServiceServer.bindTo(builder).build();
        client = builder.build();
        clock = new MutableClock(Instant.parse("2026-12-12T09:00:00Z"));
    }

    @Test
    void theSignatureIsTheOneAuthChecks() {
        assertThat(AuthAvatarUrls.signature(KEY.getBytes(java.nio.charset.StandardCharsets.UTF_8), STUDENT, 3))
                .isEqualTo(VECTOR);
    }

    @Test
    void onlyVisiblePhotosGetASignedSameOriginUrl() {
        expectAccounts(List.of(STUDENT, HIDDEN, NO_PHOTO, UNKNOWN), """
                [{"id":"%s","displayName":"x","avatarVersion":3,"avatarHidden":false},
                 {"id":"%s","avatarVersion":5,"avatarHidden":true},
                 {"id":"%s","avatarVersion":null,"avatarHidden":false}]""".formatted(STUDENT, HIDDEN, NO_PHOTO));

        Map<UUID, String> urls = urls().urlsFor(Arrays.asList(STUDENT, HIDDEN, NO_PHOTO, UNKNOWN, null, STUDENT));

        assertThat(urls).containsOnlyKeys(STUDENT)
                .containsEntry(STUDENT, "/auth/avatars/" + STUDENT + "?v=3&sig=" + VECTOR);
        server.verify();
    }

    @Test
    void versionsAreCachedForFiveMinutes() {
        expectAccounts(List.of(STUDENT), """
                [{"id":"%s","avatarVersion":3,"avatarHidden":false}]""".formatted(STUDENT));
        AuthAvatarUrls urls = urls();
        assertThat(urls.urlsFor(List.of(STUDENT))).containsKey(STUDENT);
        server.verify();

        server.reset();
        clock.advance(Duration.ofMinutes(4));
        assertThat(urls.urlFor(STUDENT)).hasValue("/auth/avatars/" + STUDENT + "?v=3&sig=" + VECTOR);
        server.verify();

        server.reset();
        clock.advance(Duration.ofMinutes(2));
        expectAccounts(List.of(STUDENT), """
                [{"id":"%s","avatarVersion":4,"avatarHidden":true}]""".formatted(STUDENT));
        assertThat(urls.urlFor(STUDENT)).isEmpty();
        server.verify();
    }

    @Test
    void anUnreachableAuthGivesNoPhotosAndTheNextCallAsksAgain() {
        server.expect(once(), requestTo(org.hamcrest.Matchers.startsWith(BASE + "/accounts")))
                .andRespond(withException(new IOException("connection refused")));
        AuthAvatarUrls urls = urls();

        assertThat(urls.urlsFor(List.of(STUDENT))).isEmpty();
        server.verify();

        server.reset();
        server.expect(once(), requestTo(org.hamcrest.Matchers.startsWith(BASE + "/accounts")))
                .andRespond(withServerError());
        assertThat(urls.urlsFor(List.of(STUDENT))).isEmpty();
        server.verify();

        server.reset();
        expectAccounts(List.of(STUDENT), """
                [{"id":"%s","avatarVersion":3,"avatarHidden":false}]""".formatted(STUDENT));
        assertThat(urls.urlsFor(List.of(STUDENT))).containsKey(STUDENT);
        server.verify();
    }

    @Test
    void aStaleEntrySurvivesAFailedRefresh() {
        expectAccounts(List.of(STUDENT), """
                [{"id":"%s","avatarVersion":3,"avatarHidden":false}]""".formatted(STUDENT));
        AuthAvatarUrls urls = urls();
        urls.urlsFor(List.of(STUDENT));
        server.reset();
        clock.advance(Duration.ofMinutes(6));
        server.expect(once(), requestTo(org.hamcrest.Matchers.startsWith(BASE + "/accounts")))
                .andRespond(withServerError());

        assertThat(urls.urlsFor(List.of(STUDENT))).containsKey(STUDENT);
        server.verify();
    }

    @Test
    void largeRostersAreAskedForInBatchesOfAHundred() {
        List<UUID> ids = IntStream.range(0, 150).mapToObj(i -> UUID.randomUUID()).toList();
        expectAccounts(ids.subList(0, 100), "[]");
        expectAccounts(ids.subList(100, 150), "[]");

        assertThat(urls().urlsFor(ids)).isEmpty();
        server.verify();
    }

    @Test
    void withoutAKeyNothingIsSignedAndAuthIsNotAsked() {
        AuthAvatarUrls urls = new AuthAvatarUrls(client, clock, " ", "/auth/avatars/");

        assertThat(urls.urlsFor(List.of(STUDENT))).isEmpty();
        assertThat(urls.urlsFor(List.of())).isEmpty();
        server.verify();
    }

    @Test
    void theInterfaceToleratesANullId() {
        AvatarUrls urls = urls();
        assertThat(urls.urlFor(null)).isEmpty();
    }

    private AuthAvatarUrls urls() {
        return new AuthAvatarUrls(client, clock, KEY, "/auth/avatars");
    }

    private void expectAccounts(List<UUID> ids, String body) {
        String joined = ids.stream().map(UUID::toString).collect(Collectors.joining(","));
        server.expect(once(), requestTo(org.hamcrest.Matchers.startsWith(BASE + "/accounts?")))
                .andExpect(method(HttpMethod.GET))
                .andExpect(queryParam("ids", joined))
                .andRespond(withSuccess(body, MediaType.APPLICATION_JSON));
    }

    /** A clock the test moves forward. */
    private static final class MutableClock extends Clock {

        private Instant now;

        MutableClock(Instant now) {
            this.now = now;
        }

        void advance(Duration duration) {
            now = now.plus(duration);
        }

        @Override
        public ZoneId getZone() {
            return ZoneId.of("UTC");
        }

        @Override
        public Clock withZone(ZoneId zone) {
            return this;
        }

        @Override
        public Instant instant() {
            return now;
        }
    }
}
