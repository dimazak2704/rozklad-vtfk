package ua.vtc.rozklad.core.contingent.internal.claim;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.content;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.header;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.method;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.requestTo;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withException;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withNoContent;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withServerError;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withStatus;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withSuccess;

import java.net.SocketTimeoutException;
import java.time.Instant;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.test.web.client.MockRestServiceServer;
import org.springframework.web.client.RestClient;

/** The HTTP contract of the claim tickets in auth as core speaks it. */
class HttpClaimTicketClientTest {

    private static final String BASE = "http://auth.test/auth/internal";
    private static final UUID TICKET = UUID.fromString("b0000000-0000-4000-8000-0000000000aa");
    private static final UUID ACCOUNT = UUID.fromString("b0000000-0000-4000-8000-0000000000bb");

    private MockRestServiceServer server;
    private HttpClaimTicketClient client;

    @BeforeEach
    void setUp() {
        RestClient.Builder builder = RestClient.builder().baseUrl(BASE);
        server = MockRestServiceServer.bindTo(builder).build();
        client = new HttpClaimTicketClient(builder.build());
    }

    @Test
    void registerPostsTheHashAndTheActor() {
        server.expect(requestTo(BASE + "/accounts/claim-tickets")).andExpect(method(HttpMethod.POST))
                .andExpect(header("X-Actor", "admin"))
                .andExpect(content().json("""
                        {"id":"%s","codeHash":"abc","accountId":"%s","displayName":"Зразкова Ніна",
                         "studentHint":"Зразкова Н.","groupCode":"4КІ1","emailDomain":null,
                         "expiresAt":"2026-11-23T08:00:00Z"}""".formatted(TICKET, ACCOUNT)))
                .andRespond(withStatus(HttpStatus.CREATED).contentType(MediaType.APPLICATION_JSON).body("{}"));

        client.register(ticket(), "admin");
        server.verify();
    }

    @Test
    void aConflictCarriesTheCodeOfAuth() {
        server.expect(requestTo(BASE + "/accounts/claim-tickets")).andRespond(withStatus(HttpStatus.CONFLICT)
                .contentType(MediaType.APPLICATION_PROBLEM_JSON)
                .body("{\"status\":409,\"code\":\"already-linked\",\"detail\":\"x\"}"));

        assertThatThrownBy(() -> client.register(ticket(), "admin"))
                .isInstanceOfSatisfying(ClaimTicketClient.Refused.class,
                        refused -> assertThat(refused.code()).isEqualTo("already-linked"));
    }

    @Test
    void serverErrorsTimeoutsAndBadRequestsAreUnavailable() {
        server.expect(requestTo(BASE + "/accounts/claim-tickets")).andRespond(withServerError());
        assertThatThrownBy(() -> client.register(ticket(), null)).isInstanceOf(ClaimTicketClient.Unavailable.class);
        server.reset();
        server.expect(requestTo(BASE + "/accounts/claim-tickets"))
                .andRespond(withException(new SocketTimeoutException("slow")));
        assertThatThrownBy(() -> client.register(ticket(), null)).isInstanceOf(ClaimTicketClient.Unavailable.class);
        server.reset();
        server.expect(requestTo(BASE + "/accounts/claim-tickets")).andRespond(withStatus(HttpStatus.BAD_REQUEST));
        assertThatThrownBy(() -> client.register(ticket(), null)).isInstanceOf(ClaimTicketClient.Unavailable.class);
    }

    @Test
    void revokeIgnoresAnUnknownTicketAndStateReadsAuth() {
        server.expect(requestTo(BASE + "/accounts/claim-tickets/" + TICKET)).andExpect(method(HttpMethod.DELETE))
                .andExpect(header("X-Actor", "rozklad-core")).andRespond(withNoContent());
        server.expect(requestTo(BASE + "/accounts/claim-tickets/" + TICKET)).andExpect(method(HttpMethod.DELETE))
                .andRespond(withStatus(HttpStatus.NOT_FOUND));
        server.expect(requestTo(BASE + "/accounts/claim-tickets/" + TICKET)).andExpect(method(HttpMethod.GET))
                .andRespond(withSuccess("{\"id\":\"%s\",\"state\":\"USED\"}".formatted(TICKET),
                        MediaType.APPLICATION_JSON));
        server.expect(requestTo(BASE + "/accounts/claim-tickets/" + TICKET)).andExpect(method(HttpMethod.GET))
                .andRespond(withStatus(HttpStatus.NOT_FOUND));

        client.revoke(TICKET, " ");
        client.revoke(TICKET, "admin");
        assertThat(client.state(TICKET)).hasValue("USED");
        assertThat(client.state(TICKET)).isEmpty();
        server.verify();
    }

    private static ClaimTicketClient.Ticket ticket() {
        return new ClaimTicketClient.Ticket(TICKET, "abc", ACCOUNT, "Зразкова Ніна", "Зразкова Н.", "4КІ1", null,
                Instant.parse("2026-11-23T08:00:00Z"));
    }
}
