package ua.vtc.rozklad.core.curator.internal.access;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.test.web.client.ExpectedCount.once;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.method;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.queryParam;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.requestTo;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withServerError;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withStatus;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withSuccess;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.UUID;
import org.hamcrest.Matchers;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.test.web.client.MockRestServiceServer;
import org.springframework.web.client.RestClient;

/**
 * Core's side of {@code GET /api/internal/bindings/students}: it sends the group and the roster and reads the shared
 * fixture {@code testdata/contracts/internal/student-bindings.json}; every failure of notification is
 * {@link TelegramBindings.Unavailable}.
 */
class NotificationTelegramBindingsTest {

    private static final String BASE = "http://notification.test";
    private static final UUID GROUP = UUID.fromString("5f1c2a60-0000-4000-8000-000000000041");
    private static final UUID BOUND = UUID.fromString("5f1c2a60-0000-4000-8000-0000000000a1");
    private static final UUID OTHER = UUID.fromString("5f1c2a60-0000-4000-8000-0000000000a2");

    private MockRestServiceServer server;
    private NotificationTelegramBindings bindings;

    @BeforeEach
    void setUp() {
        RestClient.Builder builder = RestClient.builder().baseUrl(BASE);
        server = MockRestServiceServer.bindTo(builder).build();
        bindings = new NotificationTelegramBindings(builder.build());
    }

    @Test
    void sendsTheGroupAndTheRosterAndReadsTheFixture() throws Exception {
        server.expect(once(), requestTo(Matchers.startsWith(BASE + NotificationTelegramBindings.PATH)))
                .andExpect(method(HttpMethod.GET))
                .andExpect(queryParam("groupId", GROUP.toString()))
                .andExpect(queryParam("studentId", BOUND.toString(), OTHER.toString()))
                .andRespond(withSuccess(fixture(), MediaType.APPLICATION_JSON));

        assertThat(bindings.linkedStudents(GROUP, List.of(BOUND, OTHER))).containsExactly(BOUND);
        server.verify();
    }

    @Test
    void anyFailureOfNotificationIsUnavailable() {
        server.expect(requestTo(Matchers.startsWith(BASE))).andRespond(withServerError());
        assertThatThrownBy(() -> bindings.linkedStudents(GROUP, List.of(BOUND)))
                .isInstanceOf(TelegramBindings.Unavailable.class);

        server.reset();
        server.expect(requestTo(Matchers.startsWith(BASE))).andRespond(withStatus(HttpStatus.FORBIDDEN));
        assertThatThrownBy(() -> bindings.linkedStudents(GROUP, List.of(BOUND)))
                .isInstanceOf(TelegramBindings.Unavailable.class);

        server.reset();
        server.expect(requestTo(Matchers.startsWith(BASE)))
                .andRespond(withSuccess("{\"groupId\":\"" + GROUP + "\"}", MediaType.APPLICATION_JSON));
        assertThatThrownBy(() -> bindings.linkedStudents(GROUP, List.of(BOUND)))
                .isInstanceOf(TelegramBindings.Unavailable.class);
    }

    private static String fixture() throws Exception {
        String relative = "testdata/contracts/internal/student-bindings.json";
        Path dir = Path.of("").toAbsolutePath();
        while (dir != null && !Files.exists(dir.resolve(relative))) {
            dir = dir.getParent();
        }
        if (dir == null) {
            throw new IllegalStateException(relative + " not found above the working directory");
        }
        return Files.readString(dir.resolve(relative), StandardCharsets.UTF_8);
    }
}
