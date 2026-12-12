package ua.vtc.rozklad.core.classroom.internal.gateway;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import ua.vtc.rozklad.core.classroom.ClassroomLink.Course;
import ua.vtc.rozklad.core.classroom.CuratorState;
import ua.vtc.rozklad.core.classroom.internal.gateway.ClassroomGateway.Actor;
import ua.vtc.rozklad.core.classroom.internal.gateway.ClassroomGatewayException.Reason;
import ua.vtc.rozklad.core.classroom.internal.gateway.DomainClassroomGatewayTest.MutableClock;
import ua.vtc.rozklad.core.shared.http.ExternalRestClients;

/**
 * Provider {@code teacher}: the teacher's own Google grant, its short-lived access token fetched from auth
 * ({@code POST /auth/internal/google/classroom-token}, the shared contract fixtures
 * {@code testdata/contracts/auth/classroom-token{,.request,.problem}.json} that auth's {@code ClassroomGrantIT} also
 * answers with) and used against recorded Classroom HTTP. The curator gets an invitation.
 */
class TeacherClassroomGatewayTest extends ClassroomGatewayContract {

    private static final JsonMapper JSON = JsonMapper.builder().build();

    private final MutableClock clock = new MutableClock(Instant.parse("2026-11-20T08:00:00Z"));
    private final List<String> authRequests = new CopyOnWriteArrayList<>();
    private final AtomicInteger authStatus = new AtomicInteger(200);
    private FakeGoogle google;
    private HttpServer auth;
    private TeacherClassroomGateway gateway;
    private JsonNode request;
    private JsonNode success;
    private JsonNode problem;

    @BeforeEach
    void start() throws IOException {
        request = fixture("classroom-token.request.json");
        success = fixture("classroom-token.json");
        problem = fixture("classroom-token.problem.json");
        google = new FakeGoogle(null);
        auth = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0);
        auth.createContext("/auth/internal/google/classroom-token", exchange -> {
            String body = new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8);
            authRequests.add(exchange.getRequestMethod() + " " + exchange.getRequestURI().getPath() + " "
                    + exchange.getRequestHeaders().getFirst("Content-Type") + " " + body);
            int status = authStatus.get();
            String answer;
            if (status == 200) {
                // токен для фейкового Google — «token:<e-mail>»; строк дії з годинника тесту
                answer = "{\"accessToken\":\"token:" + OWNER_EMAIL + "\",\"expiresAt\":\""
                        + clock.instant().plus(Duration.ofHours(1)) + "\"}";
            } else if (status == 409) {
                answer = JSON.writeValueAsString(problem);
            } else if (status == 503) {
                answer = "{\"status\":503,\"code\":\"classroom-grant-unavailable\"}";
            } else {
                answer = "{\"status\":" + status + "}";
            }
            byte[] bytes = answer.getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().add("Content-Type", status == 200 ? "application/json"
                    : "application/problem+json");
            exchange.sendResponseHeaders(status, bytes.length);
            exchange.getResponseBody().write(bytes);
            exchange.close();
        });
        auth.start();
        ExternalRestClients clients = new ExternalRestClients();
        AuthClassroomTokens tokens = new AuthClassroomTokens(clients.forExternal(URI.create(
                "http://127.0.0.1:" + auth.getAddress().getPort() + "/auth/internal"), Duration.ofSeconds(5)),
                JSON, clock);
        gateway = new TeacherClassroomGateway(new GoogleClassroomRest(clients.forExternal(URI.create(google.url()),
                Duration.ofSeconds(5)), JSON), tokens);
    }

    @AfterEach
    void stop() {
        google.close();
        auth.stop(0);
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
        return CuratorState.INVITED;
    }

    @Test
    void theRequestMatchesTheAuthContractAndTheTokenIsCached() {
        gateway.create(owner(), draft("p:rozklad-" + UUID.randomUUID()));
        gateway.teacherCourses(owner());

        // the body has exactly the request fixture's fields
        assertThat(request.propertyNames()).containsExactly("accountId");
        assertThat(authRequests).singleElement().asString()
                .startsWith("POST /auth/internal/google/classroom-token application/json")
                .endsWith("{\"accountId\":\"" + OWNER_ACCOUNT + "\"}");
        clock.advance(Duration.ofMinutes(59).plusSeconds(1));
        gateway.teacherCourses(owner());
        assertThat(authRequests).hasSize(2);
    }

    @Test
    void theContractsSuccessShapeIsReadable() {
        Instant expiresAt = Instant.parse(success.path("expiresAt").asString());
        AccessToken token = new AccessToken(success.path("accessToken").asString(), expiresAt);
        assertThat(token.usableAt(expiresAt.minus(Duration.ofMinutes(2)))).isTrue();
        assertThat(token.usableAt(expiresAt.minusSeconds(30))).isFalse();
        assertThat(token.toString()).doesNotContain(success.path("accessToken").asString());
        assertThat(problem.path("status").asInt()).isEqualTo(409);
    }

    @Test
    void withoutAGrantTheTeacherIsAskedToConnectGoogle() {
        authStatus.set(409);
        assertReason(() -> gateway.teacherCourses(owner()), Reason.GRANT_REQUIRED);
        assertReason(() -> gateway.teacherCourses(new Actor(null, OWNER_EMAIL)), Reason.GRANT_REQUIRED);
        assertThat(google.requests).isEmpty();
    }

    @Test
    void anAuthWithoutTheEndpointOrDownIsReported() {
        authStatus.set(404);
        assertReason(() -> gateway.teacherCourses(owner()), Reason.NOT_CONFIGURED);
        authStatus.set(503);
        assertReason(() -> gateway.teacherCourses(owner()), Reason.NOT_CONFIGURED);
        authStatus.set(502);
        assertReason(() -> gateway.teacherCourses(owner()), Reason.UNAVAILABLE);
        auth.stop(0);
        assertReason(() -> gateway.teacherCourses(owner()), Reason.UNAVAILABLE);
    }

    @Test
    void aTokenGoogleRefusesIsForgottenAndFetchedAgain() {
        gateway.teacherCourses(owner());
        google.failNext("GET /v1/courses", 401, "UNAUTHENTICATED");
        assertReason(() -> gateway.teacherCourses(owner()), Reason.UNAUTHORIZED);
        gateway.teacherCourses(owner());
        assertThat(authRequests).hasSize(2);
    }

    @Test
    void theCuratorIsInvitedByTheOwner() {
        Course course = gateway.create(owner(), draft("p:rozklad-" + UUID.randomUUID()));
        gateway.addCoTeacher(owner(), course.id(), "curator@college.test");

        assertThat(google.isInvited(course.id(), "curator@college.test")).isTrue();
        assertThat(google.requests).anySatisfy(line -> assertThat(line).startsWith("POST /v1/invitations ")
                .contains("\"role\":\"TEACHER\"").contains("\"courseId\":\"" + course.id() + "\""));
    }

    private static JsonNode fixture(String name) throws IOException {
        String relative = "testdata/contracts/auth/" + name;
        Path dir = Path.of("").toAbsolutePath();
        while (dir != null && !Files.exists(dir.resolve(relative))) {
            dir = dir.getParent();
        }
        if (dir == null) {
            throw new IllegalStateException(relative + " not found above the working directory");
        }
        return JSON.readTree(Files.readString(dir.resolve(relative), StandardCharsets.UTF_8));
    }

    private static void assertReason(Runnable call, Reason reason) {
        assertThatThrownBy(call::run).isInstanceOfSatisfying(ClassroomGatewayException.class,
                e -> assertThat(e.reason()).isEqualTo(reason));
    }
}
