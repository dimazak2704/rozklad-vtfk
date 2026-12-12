package ua.vtc.rozklad.core.contingent.internal.claim;

import java.net.URI;
import java.time.Duration;
import java.util.Optional;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.MediaType;
import org.springframework.http.ProblemDetail;
import org.springframework.stereotype.Component;
import org.springframework.web.client.HttpClientErrorException;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientException;
import org.springframework.web.client.RestClientResponseException;
import ua.vtc.rozklad.core.shared.http.ServiceRestClients;

/**
 * {@link ClaimTicketClient} over HTTP, its own client from {@link ServiceRestClients} (so it needs nothing of the
 * identity module): the registration {@value #REGISTRATION} ({@code rozklad-core} with scope {@code accounts.manage},
 * which the internal API of auth requires), the base URL of that API ({@code AUTH_INTERNAL_URL}) and short timeouts:
 * the admin waits, and the call runs while the student row is locked.
 */
@Component
class HttpClaimTicketClient implements ClaimTicketClient {

    static final String REGISTRATION = "rozklad-auth-admin";
    static final String ACTOR = "X-Actor";
    private static final String PATH = "/accounts/claim-tickets";

    private final RestClient http;

    @Autowired
    HttpClaimTicketClient(ServiceRestClients clients,
            @Value("${app.identity.accounts-api.url:http://localhost:8085/auth/internal}") URI baseUrl) {
        this(clients.forRegistration(REGISTRATION, baseUrl, Duration.ofSeconds(3), Duration.ofSeconds(8)));
    }

    HttpClaimTicketClient(RestClient http) {
        this.http = http;
    }

    @Override
    public void register(Ticket ticket, String actor) {
        try {
            http.post().uri(PATH).header(ACTOR, actor(actor)).contentType(MediaType.APPLICATION_JSON).body(ticket)
                    .retrieve().toBodilessEntity();
        } catch (HttpClientErrorException.Conflict refused) {
            throw new Refused(code(refused));
        } catch (RestClientException | IllegalStateException failed) {
            throw new Unavailable("auth did not register the claim ticket: " + failed.getMessage(), failed);
        }
    }

    @Override
    public void revoke(UUID ticketId, String actor) {
        try {
            http.delete().uri(PATH + "/{id}", ticketId).header(ACTOR, actor(actor)).retrieve().toBodilessEntity();
        } catch (HttpClientErrorException.NotFound unknown) {
            // квитка в auth немає: зупиняти нічого
        } catch (RestClientException | IllegalStateException failed) {
            throw new Unavailable("auth did not revoke the claim ticket: " + failed.getMessage(), failed);
        }
    }

    @Override
    public Optional<String> state(UUID ticketId) {
        try {
            TicketState state = http.get().uri(PATH + "/{id}", ticketId).retrieve().body(TicketState.class);
            return Optional.ofNullable(state).map(TicketState::state);
        } catch (HttpClientErrorException.NotFound unknown) {
            return Optional.empty();
        } catch (RestClientException | IllegalStateException failed) {
            throw new Unavailable("auth did not answer the claim ticket state: " + failed.getMessage(), failed);
        }
    }

    private static String code(RestClientResponseException refused) {
        try {
            ProblemDetail problem = refused.getResponseBodyAs(ProblemDetail.class);
            Object code = problem == null || problem.getProperties() == null ? null : problem.getProperties().get("code");
            return code == null ? "conflict" : code.toString();
        } catch (RuntimeException unreadable) {
            return "conflict";
        }
    }

    private static String actor(String actor) {
        return actor == null || actor.isBlank() ? "rozklad-core" : actor;
    }

    record TicketState(UUID id, String state) {
    }
}
