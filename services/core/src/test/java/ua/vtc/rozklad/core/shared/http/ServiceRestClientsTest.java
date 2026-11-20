package ua.vtc.rozklad.core.shared.http;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.URI;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.Arrays;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.stream.Collectors;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.security.oauth2.client.InMemoryOAuth2AuthorizedClientService;
import org.springframework.security.oauth2.client.registration.ClientRegistration;
import org.springframework.security.oauth2.client.registration.InMemoryClientRegistrationRepository;
import org.springframework.security.oauth2.core.AuthorizationGrantType;
import org.springframework.security.oauth2.core.OAuth2AuthorizationException;
import org.springframework.web.client.HttpClientErrorException;
import org.springframework.web.client.ResourceAccessException;
import org.springframework.web.client.RestClient;

/**
 * {@link ServiceRestClients} against a real HTTP server that plays both the token endpoint of auth and the called
 * service: which token is fetched (registration, scope, client authentication), that it is sent and cached, that a
 * refused token is forgotten, and how failures surface.
 */
class ServiceRestClientsTest {

    private static final String ACCOUNTS_REGISTRATION = "rozklad-auth-admin";
    private static final String CLIENT_SECRET = "test-only-core-secret";

    private HttpServer server;
    private URI base;
    private final List<Map<String, String>> tokenRequests = new CopyOnWriteArrayList<>();
    private final List<String> serviceAuthorizations = new CopyOnWriteArrayList<>();
    private final List<String> serviceActors = new CopyOnWriteArrayList<>();
    private final AtomicInteger issued = new AtomicInteger();
    private volatile int tokenStatus = 200;
    private volatile int serviceStatus = 200;
    private volatile long serviceDelayMillis;
    private ServiceRestClients clients;

    @BeforeEach
    void start() throws IOException {
        server = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0);
        server.createContext("/auth/oauth2/token", this::token);
        server.createContext("/svc", this::service);
        server.start();
        base = URI.create("http://127.0.0.1:" + server.getAddress().getPort());

        var registrations = new InMemoryClientRegistrationRepository(
                registration(ServiceRestClients.SERVICE_REGISTRATION, null),
                registration(ACCOUNTS_REGISTRATION, "accounts.manage"));
        var properties = new ServicesProperties(base.resolve("/svc"), base.resolve("/svc"), Duration.ofSeconds(2));
        clients = new ServiceRestClients(RestClient.builder(), registrations,
                new InMemoryOAuth2AuthorizedClientService(registrations), properties);
    }

    @AfterEach
    void stop() {
        server.stop(0);
    }

    @Test
    void aServiceCallCarriesACoreTokenWithoutAnyScope() {
        RestClient notification = clients.forService(base.resolve("/svc"), Duration.ofSeconds(2));

        String body = notification.get().uri("/ping").retrieve().body(String.class);

        assertThat(body).isEqualTo("pong");
        assertThat(serviceAuthorizations).containsExactly("Bearer token-1");
        assertThat(tokenRequests).singleElement().satisfies(request -> {
            assertThat(request).containsEntry("grant_type", "client_credentials").doesNotContainKey("scope");
            assertThat(request.get("authorization"))
                    .isEqualTo(basic("rozklad-core", CLIENT_SECRET));
        });
    }

    @Test
    void theTokenIsFetchedOnceAndReusedByEveryClient() {
        RestClient first = clients.forService(base.resolve("/svc").toString(), Duration.ofSeconds(2));
        RestClient second = clients.notification();

        first.get().uri("/ping").retrieve().toBodilessEntity();
        second.get().uri("/ping").retrieve().toBodilessEntity();
        clients.importer().get().uri("/ping").retrieve().toBodilessEntity();

        assertThat(tokenRequests).hasSize(1);
        assertThat(serviceAuthorizations).containsOnly("Bearer token-1").hasSize(3);
    }

    @Test
    void theDefaultClientsAreBuiltOnceSoACallPerRequestOpensNoNewHttpClient() {
        RestClient notification = clients.notification();
        RestClient importer = clients.importer();

        assertThat(clients.notification()).isSameAs(notification);
        assertThat(clients.importer()).isSameAs(importer);
        assertThat(importer).isNotSameAs(notification);
        assertThat(clients.forService(base.resolve("/svc"), Duration.ofSeconds(2)))
                .as("forService builds a new client: once per bean")
                .isNotSameAs(clients.forService(base.resolve("/svc"), Duration.ofSeconds(2)));
    }

    @Test
    void aRefusedTokenIsForgottenSoTheNextCallGetsANewOne() {
        RestClient notification = clients.notification();
        serviceStatus = 401;

        assertThatThrownBy(() -> notification.get().uri("/ping").retrieve().toBodilessEntity())
                .isInstanceOf(HttpClientErrorException.Unauthorized.class);
        serviceStatus = 200;
        notification.get().uri("/ping").retrieve().toBodilessEntity();

        assertThat(tokenRequests).hasSize(2);
        assertThat(serviceAuthorizations).containsExactly("Bearer token-1", "Bearer token-2");
    }

    @Test
    void anotherRegistrationAsksForItsScopeAndRunsTheExtraInterceptorsFirst() {
        RestClient accounts = clients.forRegistration(ACCOUNTS_REGISTRATION, base.resolve("/svc"),
                Duration.ofSeconds(1), Duration.ofSeconds(2), (request, body, execution) -> {
                    request.getHeaders().set("X-Actor", "admin");
                    return execution.execute(request, body);
                });

        accounts.get().uri("/ping").retrieve().toBodilessEntity();

        assertThat(tokenRequests).singleElement()
                .satisfies(request -> assertThat(request).containsEntry("scope", "accounts.manage"));
        assertThat(serviceActors).containsExactly("admin");
        assertThat(serviceAuthorizations).containsExactly("Bearer token-1");
    }

    @Test
    void aFailedTokenRequestNeverReachesTheService() {
        tokenStatus = 401;
        RestClient notification = clients.notification();

        assertThatThrownBy(() -> notification.get().uri("/ping").retrieve().toBodilessEntity())
                .isInstanceOf(OAuth2AuthorizationException.class);
        assertThat(serviceAuthorizations).isEmpty();
    }

    @Test
    void aSlowServiceEndsWithTheReadTimeout() {
        serviceDelayMillis = 1_500;
        RestClient notification = clients.forService(base.resolve("/svc"), Duration.ofMillis(200));

        assertThatThrownBy(() -> notification.get().uri("/ping").retrieve().toBodilessEntity())
                .isInstanceOf(ResourceAccessException.class);
    }

    @Test
    void misconfigurationFailsWhenTheClientIsMade() {
        assertThatThrownBy(() -> clients.forRegistration("unknown", base, Duration.ofSeconds(1), Duration.ofSeconds(1)))
                .isInstanceOf(IllegalStateException.class).hasMessageContaining("unknown");
        assertThatThrownBy(() -> clients.forService(URI.create("/relative"), Duration.ofSeconds(1)))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> clients.forService(URI.create("ftp://files.test"), Duration.ofSeconds(1)))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> clients.forService(" ", Duration.ofSeconds(1)))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> clients.forService(base, Duration.ZERO))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> clients.forService(base, Duration.ofSeconds(-1)))
                .isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    void connectingNeverWaitsLongerThanFiveSeconds() {
        assertThat(ServiceRestClients.connectTimeout(Duration.ofSeconds(30))).isEqualTo(Duration.ofSeconds(5));
        assertThat(ServiceRestClients.connectTimeout(Duration.ofSeconds(2))).isEqualTo(Duration.ofSeconds(2));
    }

    private ClientRegistration registration(String id, String scope) {
        var builder = ClientRegistration.withRegistrationId(id)
                .clientId("rozklad-core")
                .clientSecret(CLIENT_SECRET)
                .authorizationGrantType(AuthorizationGrantType.CLIENT_CREDENTIALS)
                .tokenUri(base.resolve("/auth/oauth2/token").toString());
        if (scope != null) {
            builder.scope(scope);
        }
        return builder.build();
    }

    private void token(HttpExchange exchange) throws IOException {
        String form = new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8);
        Map<String, String> request = new java.util.HashMap<>(Arrays.stream(form.split("&"))
                .filter(pair -> !pair.isEmpty())
                .map(pair -> pair.split("=", 2))
                .collect(Collectors.toMap(pair -> URLDecoder.decode(pair[0], StandardCharsets.UTF_8),
                        pair -> pair.length > 1 ? URLDecoder.decode(pair[1], StandardCharsets.UTF_8) : "")));
        request.put("authorization", exchange.getRequestHeaders().getFirst("Authorization"));
        tokenRequests.add(request);
        if (tokenStatus != 200) {
            respond(exchange, tokenStatus, "{\"error\":\"invalid_client\"}");
            return;
        }
        respond(exchange, 200, """
                {"access_token":"token-%d","token_type":"Bearer","expires_in":300}""".formatted(issued.incrementAndGet()));
    }

    private void service(HttpExchange exchange) throws IOException {
        serviceAuthorizations.add(exchange.getRequestHeaders().getFirst("Authorization"));
        String actor = exchange.getRequestHeaders().getFirst("X-Actor");
        if (actor != null) {
            serviceActors.add(actor);
        }
        if (serviceDelayMillis > 0) {
            try {
                Thread.sleep(serviceDelayMillis);
            } catch (InterruptedException ex) {
                Thread.currentThread().interrupt();
            }
        }
        if (serviceStatus != 200) {
            respond(exchange, serviceStatus, "");
            return;
        }
        exchange.getResponseHeaders().set("Content-Type", "text/plain");
        byte[] body = "pong".getBytes(StandardCharsets.UTF_8);
        exchange.sendResponseHeaders(HttpStatus.OK.value(), body.length);
        exchange.getResponseBody().write(body);
        exchange.close();
    }

    private static void respond(HttpExchange exchange, int status, String json) throws IOException {
        byte[] body = json.getBytes(StandardCharsets.UTF_8);
        exchange.getResponseHeaders().set("Content-Type", "application/json");
        exchange.sendResponseHeaders(status, body.length == 0 ? -1 : body.length);
        if (body.length > 0) {
            exchange.getResponseBody().write(body);
        }
        exchange.close();
    }

    private static String basic(String user, String password) {
        return "Basic " + Base64.getEncoder().encodeToString((user + ":" + password).getBytes(StandardCharsets.UTF_8));
    }
}
