package ua.vtc.rozklad.core.classroom.internal.gateway;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.NoSuchAlgorithmException;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.Base64;
import java.util.UUID;
import java.util.function.Supplier;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import ua.vtc.rozklad.core.classroom.ClassroomLink.Course;
import ua.vtc.rozklad.core.classroom.CourseState;
import ua.vtc.rozklad.core.classroom.CuratorState;
import ua.vtc.rozklad.core.classroom.internal.gateway.ClassroomGateway.Actor;
import ua.vtc.rozklad.core.classroom.internal.gateway.ClassroomGatewayException.Reason;
import ua.vtc.rozklad.core.shared.http.ExternalRestClients;

/**
 * Provider {@code domain} over recorded HTTP ({@link FakeGoogle}): the contract, the service account assertion
 * (RS256, claims, one hour), token caching, the curator added by the domain admin or invited by the owner, paging,
 * and how Google's errors map to reasons. No call leaves the machine.
 */
class DomainClassroomGatewayTest extends ClassroomGatewayContract {

    private static final JsonMapper JSON = JsonMapper.builder().build();
    private static final String ADMIN = "admin@college.test";
    private static final KeyPair KEYS = keys();

    private final MutableClock clock = new MutableClock(Instant.parse("2026-11-20T08:00:00Z"));
    private FakeGoogle google;
    private DomainClassroomGateway gateway;

    @BeforeEach
    void startGoogle() throws Exception {
        google = new FakeGoogle(KEYS.getPublic());
        google.admins.add(ADMIN);
        gateway = gateway(ADMIN, () -> ServiceAccountKey.parse(keyFile(), JSON));
    }

    @AfterEach
    void stopGoogle() {
        google.close();
    }

    @Override
    protected ClassroomGateway gateway() {
        return gateway;
    }

    @Override
    protected String foreignCourseOfOwner() {
        return google.existingCourse(OWNER_EMAIL, "Мій старий клас", "ACTIVE");
    }

    @Override
    protected CuratorState expectedCuratorState() {
        return CuratorState.ADDED;
    }

    @Test
    void theAssertionImpersonatesTheOwnerWithBothScopesForAtMostAnHour() {
        gateway.create(owner(), draft("p:rozklad-" + UUID.randomUUID()));

        JsonNode recorded = google.assertions.getFirst();
        assertThat(recorded.path("header").path("alg").asString()).isEqualTo("RS256");
        assertThat(recorded.path("header").path("kid").asString()).isEqualTo("key-1");
        JsonNode claims = recorded.path("claims");
        assertThat(claims.path("iss").asString()).isEqualTo("rozklad@project.iam.gserviceaccount.test");
        assertThat(claims.path("sub").asString()).isEqualTo(OWNER_EMAIL);
        assertThat(claims.path("aud").asString()).isEqualTo(google.url() + "/token");
        assertThat(claims.path("scope").asString()).isEqualTo(
                "https://www.googleapis.com/auth/classroom.courses https://www.googleapis.com/auth/classroom.rosters");
        assertThat(claims.path("iat").asLong()).isEqualTo(clock.instant().getEpochSecond());
        assertThat(claims.path("exp").asLong() - claims.path("iat").asLong()).isEqualTo(3600);
    }

    @Test
    void theCourseIsCreatedActiveForTheOwnerUnderTheAliasInThePath() {
        String alias = "p:rozklad-" + UUID.randomUUID();
        gateway.create(owner(), draft(alias));
        gateway.get(owner(), alias);

        assertThat(google.requests).anySatisfy(line -> assertThat(line).startsWith("POST /v1/courses ")
                .contains("Bearer token:" + OWNER_EMAIL)
                .contains("\"id\":\"" + alias + "\"").contains("\"ownerId\":\"me\"")
                .contains("\"courseState\":\"ACTIVE\"").contains("\"section\":\"4КІ1\""));
        // двокрапку псевдоніма кодують, як клієнтські бібліотеки Google
        assertThat(google.requests).anySatisfy(line -> assertThat(line)
                .startsWith("GET /v1/courses/p%3Arozklad-"));
    }

    @Test
    void tokensAreCachedPerUserUntilAMinuteBeforeTheyExpire() {
        gateway.create(owner(), draft("p:rozklad-" + UUID.randomUUID()));
        gateway.teacherCourses(owner());
        assertThat(google.tokenCalls).hasValue(1);

        clock.advance(Duration.ofMinutes(58));
        gateway.teacherCourses(owner());
        assertThat(google.tokenCalls).hasValue(1);
        clock.advance(Duration.ofMinutes(1).plusSeconds(1));
        gateway.teacherCourses(owner());
        assertThat(google.tokenCalls).hasValue(2);
    }

    @Test
    void withoutAnAdminTheOwnerInvitesTheCurator() {
        DomainClassroomGateway inviting = gateway(null, () -> ServiceAccountKey.parse(keyFile(), JSON));
        Course course = inviting.create(owner(), draft("p:rozklad-" + UUID.randomUUID()));

        assertThat(inviting.addCoTeacher(owner(), course.id(), "curator@college.test"))
                .isEqualTo(CuratorState.INVITED);
        assertThat(google.isInvited(course.id(), "curator@college.test")).isTrue();
        assertThat(google.isTeacher(course.id(), "curator@college.test")).isFalse();
    }

    @Test
    void theAdminAddsTheCuratorDirectly() {
        Course course = gateway.create(owner(), draft("p:rozklad-" + UUID.randomUUID()));
        gateway.addCoTeacher(owner(), course.id(), "curator@college.test");

        assertThat(google.isTeacher(course.id(), "curator@college.test")).isTrue();
        assertThat(google.requests).anySatisfy(line -> assertThat(line)
                .startsWith("POST /v1/courses/" + course.id() + "/teachers ").contains("Bearer token:" + ADMIN));
    }

    @Test
    void theListFollowsNextPageTokenAndShowsProvisionedCourses() {
        String first = google.existingCourse(OWNER_EMAIL, "Перший", "ACTIVE");
        String second = google.existingCourse(OWNER_EMAIL, "Другий", "PROVISIONED");
        String archived = google.existingCourse(OWNER_EMAIL, "Архівний", "ARCHIVED");
        String others = google.existingCourse("other@college.test", "Чужий", "ACTIVE");

        var courses = gateway.teacherCourses(owner());

        assertThat(courses).extracting(Course::id).containsExactly(first, second).doesNotContain(archived, others);
        assertThat(courses.get(1).state()).isEqualTo(CourseState.PROVISIONED);
        assertThat(courses.get(1).enrollmentCode()).isNull();
        assertThat(google.requests).anySatisfy(line -> assertThat(line).contains("pageToken=1"));
    }

    @Test
    void aTeacherOutsideTheDomainIsRefusedBeforeAnyCall() {
        assertThatThrownBy(() -> gateway.create(new Actor(OWNER_ACCOUNT, "someone@gmail.test"),
                draft("p:rozklad-" + UUID.randomUUID())))
                .isInstanceOfSatisfying(ClassroomGatewayException.class,
                        e -> assertThat(e.reason()).isEqualTo(Reason.ACTOR_EMAIL));
        assertThatThrownBy(() -> gateway.create(new Actor(OWNER_ACCOUNT, null), draft("p:rozklad-x")))
                .isInstanceOf(ClassroomGatewayException.class);
        assertThat(google.requests).isEmpty();
    }

    @Test
    void googlesErrorsMapToReasons() {
        google.failNext("POST /v1/courses", 429, "RESOURCE_EXHAUSTED");
        assertReason(() -> gateway.create(owner(), draft("p:rozklad-" + UUID.randomUUID())), Reason.RATE_LIMITED);
        google.failNext("POST /v1/courses", 503, "UNAVAILABLE");
        assertReason(() -> gateway.create(owner(), draft("p:rozklad-" + UUID.randomUUID())), Reason.UNAVAILABLE);
        google.failNext("POST /v1/courses", 403, "PERMISSION_DENIED");
        assertReason(() -> gateway.create(owner(), draft("p:rozklad-" + UUID.randomUUID())),
                Reason.PERMISSION_DENIED);
        google.failNext("POST /v1/courses", 400, "FAILED_PRECONDITION");
        assertReason(() -> gateway.create(owner(), draft("p:rozklad-" + UUID.randomUUID())),
                Reason.FAILED_PRECONDITION);
        google.failNext("POST /v1/courses", 502, null);
        assertReason(() -> gateway.create(owner(), draft("p:rozklad-" + UUID.randomUUID())), Reason.UNAVAILABLE);
        google.failNext("GET /v1/courses", 401, "UNAUTHENTICATED");
        assertReason(() -> gateway.teacherCourses(owner()), Reason.UNAUTHORIZED);
    }

    @Test
    void tokenEndpointErrorsMapToReasons() {
        assertReason(() -> gateway.create(new Actor(OWNER_ACCOUNT, "nobody@college.test"), draft("p:rozklad-x")),
                Reason.UNAUTHORIZED);
        google.failNext("POST /token", 500, null);
        assertReason(() -> gateway.teacherCourses(owner()), Reason.UNAVAILABLE);
        // підпис іншим ключем: Google відповідає invalid_grant
        DomainClassroomGateway wrongKey = gateway(null, () -> ServiceAccountKey.parse(keyFile(keys()), JSON));
        assertReason(() -> wrongKey.teacherCourses(owner()), Reason.UNAUTHORIZED);
    }

    @Test
    void aBrokenKeyFileIsNotConfigured() {
        DomainClassroomGateway broken = gateway(null,
                () -> ServiceAccountKey.parse("{\"client_email\":\"x\"}".getBytes(StandardCharsets.UTF_8), JSON));
        assertReason(() -> broken.teacherCourses(owner()), Reason.NOT_CONFIGURED);
        assertThatThrownBy(() -> ServiceAccountKey.parse("not json".getBytes(StandardCharsets.UTF_8), JSON))
                .isInstanceOfSatisfying(ClassroomGatewayException.class,
                        e -> assertThat(e.reason()).isEqualTo(Reason.NOT_CONFIGURED));
        assertThat(ServiceAccountKey.parse(keyFile(), JSON).toString()).doesNotContain("PRIVATE");
    }

    @Test
    void anUnreachableGoogleIsUnavailable() {
        google.close();
        assertReason(() -> gateway.teacherCourses(owner()), Reason.UNAVAILABLE);
    }

    private DomainClassroomGateway gateway(String adminEmail, Supplier<ServiceAccountKey> key) {
        ExternalRestClients clients = new ExternalRestClients();
        Duration timeout = Duration.ofSeconds(5);
        ServiceAccountTokens tokens = new ServiceAccountTokens(clients.forExternal(URI.create(google.url()), timeout),
                google.url() + "/token", key, JSON, clock);
        GoogleClassroomRest rest = new GoogleClassroomRest(clients.forExternal(URI.create(google.url()), timeout),
                JSON);
        return new DomainClassroomGateway(rest, tokens, email -> email.endsWith("@college.test"), adminEmail);
    }

    private static void assertReason(Runnable call, Reason reason) {
        assertThatThrownBy(call::run).isInstanceOfSatisfying(ClassroomGatewayException.class,
                e -> assertThat(e.reason()).isEqualTo(reason));
    }

    private static byte[] keyFile() {
        return keyFile(KEYS);
    }

    /** A service account key file in Google's format with a key generated for the test. */
    private static byte[] keyFile(KeyPair keys) {
        String pem = "-----BEGIN PRIVATE KEY-----\n"
                + Base64.getMimeEncoder(64, "\n".getBytes(StandardCharsets.US_ASCII))
                        .encodeToString(keys.getPrivate().getEncoded())
                + "\n-----END PRIVATE KEY-----\n";
        return JSON.writeValueAsString(java.util.Map.of("type", "service_account", "project_id", "project",
                "private_key_id", "key-1", "private_key", pem,
                "client_email", "rozklad@project.iam.gserviceaccount.test")).getBytes(StandardCharsets.UTF_8);
    }

    private static KeyPair keys() {
        try {
            KeyPairGenerator generator = KeyPairGenerator.getInstance("RSA");
            generator.initialize(2048);
            return generator.generateKeyPair();
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }

    /** A clock the test moves forward. */
    static final class MutableClock extends Clock {

        private Instant now;

        MutableClock(Instant now) {
            this.now = now;
        }

        void advance(Duration duration) {
            now = now.plus(duration);
        }

        @Override
        public ZoneId getZone() {
            return ZoneOffset.UTC;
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
