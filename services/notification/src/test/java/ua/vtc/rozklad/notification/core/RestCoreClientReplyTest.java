package ua.vtc.rozklad.notification.core;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowableOfType;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.anything;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withStatus;

import java.net.URI;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.test.web.client.MockRestServiceServer;
import org.springframework.web.client.RestClient;
import ua.vtc.rozklad.contracts.ConfirmationDecision;
import ua.vtc.rozklad.notification.config.ServiceUrlsProperties;

/** core's 409 has several reasons; only the ProblemDetail type tells a decided change from one still waiting. */
class RestCoreClientReplyTest {

    private final RestClient.Builder service = RestClient.builder().baseUrl("http://core:8081");
    private final MockRestServiceServer server = MockRestServiceServer.bindTo(service).build();
    private final RestCoreClient client = new RestCoreClient(service.build(), RestClient.builder(),
            new ServiceUrlsProperties(URI.create("http://core:8081"), URI.create("http://importer:8083"),
                    URI.create("http://localhost:5180")));

    @Test
    void theProblemTypeTellsWhetherTheChangeStillWaits() {
        assertThat(rejected("urn:rozklad:problem:conflict").isDecidedConflict()).isTrue();
        assertThat(rejected("about:blank").isDecidedConflict()).isTrue();
        assertThat(rejected("urn:rozklad:problem:schedule-conflict").isDecidedConflict()).isFalse();
        assertThat(rejected("urn:rozklad:problem:schedule-conflict").isStaleData()).isFalse();
        assertThat(rejected("urn:rozklad:problem:stale-data").isDecidedConflict()).isFalse();
        assertThat(rejected("urn:rozklad:problem:stale-data").isStaleData()).isTrue();
        assertThat(rejected("urn:rozklad:problem:stale-data").detail()).isEqualTo("Причина");
    }

    private UpstreamRejectedException rejected(String type) {
        server.reset();
        server.expect(anything()).andRespond(withStatus(HttpStatus.CONFLICT)
                .contentType(MediaType.APPLICATION_PROBLEM_JSON)
                .body("{\"type\":\"%s\",\"title\":\"Conflict\",\"status\":409,\"detail\":\"Причина\"}"
                        .formatted(type)));
        return catchThrowableOfType(UpstreamRejectedException.class, () -> client.replyToChange(UUID.randomUUID(),
                UUID.randomUUID(), ConfirmationDecision.CONFIRM, null));
    }
}
