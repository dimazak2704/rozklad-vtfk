package ua.vtc.rozklad.notification.core;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.method;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.requestTo;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withResourceNotFound;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withServerError;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withStatus;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withSuccess;

import java.io.IOException;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.test.web.client.MockRestServiceServer;
import org.springframework.web.client.RestClient;
import ua.vtc.rozklad.notification.config.ServiceUrlsProperties;
import ua.vtc.rozklad.notification.core.CoreClient.LinkedStudent;

/**
 * {@code GET /api/internal/notify/students/by-account/{accountId}} read on the contract fixture core's controller
 * test compares its output with ({@code testdata/contracts/notify/student-by-account.json}, lane 1-3a): one shared file,
 * so the producer and the consumer cannot drift.
 */
class RestCoreClientStudentByAccountTest {

    private static final String FIXTURE = "testdata/contracts/notify/student-by-account.json";
    private static final UUID ACCOUNT = UUID.fromString("ac000000-0000-4000-8000-000000000001");
    private static final String URL = "http://core:8081/api/internal/notify/students/by-account/" + ACCOUNT;

    private final RestClient.Builder service = RestClient.builder().baseUrl("http://core:8081");
    private final MockRestServiceServer server = MockRestServiceServer.bindTo(service).build();
    private final RestCoreClient client = new RestCoreClient(service.build(), RestClient.builder(),
            new ServiceUrlsProperties(URI.create("http://core:8081"), URI.create("http://importer:8083"),
                    URI.create("http://localhost:5180")));

    @Test
    void readsTheContractFixture() throws IOException {
        server.expect(requestTo(URL)).andExpect(method(HttpMethod.GET))
                .andRespond(withSuccess(fixture(), MediaType.APPLICATION_JSON));

        LinkedStudent student = client.studentByAccount(ACCOUNT).orElseThrow();

        assertThat(student).isEqualTo(new LinkedStudent(UUID.fromString("5a1d0000-0000-4000-8000-000000000001"),
                ACCOUNT, "Ніна", UUID.fromString("6b000000-0000-4000-8000-000000000001"), "4КІ1", true, true));
        assertThat(student.reachable()).isTrue();
        server.verify();
    }

    @Test
    void anAdditiveFieldDoesNotBreakTheRead() {
        server.expect(requestTo(URL)).andRespond(withSuccess("""
                {"studentId":"5a1d0000-0000-4000-8000-000000000001","accountId":"%s","firstName":"Ніна",
                 "groupId":null,"groupCode":null,"enrolled":false,"accountActive":true,"subgroups":[1]}"""
                .formatted(ACCOUNT), MediaType.APPLICATION_JSON));

        LinkedStudent student = client.studentByAccount(ACCOUNT).orElseThrow();

        assertThat(student.enrolled()).isFalse();
        assertThat(student.reachable()).isFalse();
    }

    @Test
    void noLinkedStudentIsEmpty() {
        server.expect(requestTo(URL)).andRespond(withResourceNotFound());

        assertThat(client.studentByAccount(ACCOUNT)).isEmpty();
    }

    @Test
    void otherRefusalsAndFailuresAreNotTakenForAnAnswer() {
        server.expect(requestTo(URL)).andRespond(withStatus(HttpStatus.FORBIDDEN));
        server.expect(requestTo(URL)).andRespond(withServerError());

        assertThatThrownBy(() -> client.studentByAccount(ACCOUNT)).isInstanceOf(UpstreamRejectedException.class);
        assertThatThrownBy(() -> client.studentByAccount(ACCOUNT)).isInstanceOf(UpstreamUnavailableException.class);
    }

    /** The shared fixture at the repository root (found upwards from the working directory). */
    private static String fixture() throws IOException {
        Path dir = Path.of("").toAbsolutePath();
        while (dir != null && !Files.exists(dir.resolve(FIXTURE))) {
            dir = dir.getParent();
        }
        assertThat(dir).as("contract fixture " + FIXTURE).isNotNull();
        return Files.readString(dir.resolve(FIXTURE), StandardCharsets.UTF_8);
    }
}
