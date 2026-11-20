package ua.vtc.rozklad.core.shared.http;

import java.net.URI;
import java.net.http.HttpClient;
import java.time.Duration;
import java.util.List;
import java.util.Objects;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.http.client.ClientHttpRequestInterceptor;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.security.authentication.AnonymousAuthenticationToken;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.oauth2.client.AuthorizedClientServiceOAuth2AuthorizedClientManager;
import org.springframework.security.oauth2.client.OAuth2AuthorizedClientManager;
import org.springframework.security.oauth2.client.OAuth2AuthorizedClientProviderBuilder;
import org.springframework.security.oauth2.client.OAuth2AuthorizedClientService;
import org.springframework.security.oauth2.client.registration.ClientRegistrationRepository;
import org.springframework.security.oauth2.client.web.client.OAuth2ClientHttpRequestInterceptor;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestClient;

/**
 * The one factory of HTTP clients from core to the other services (diploma ROADMAP §5.4, DEC-32). Every client
 * sends a {@code client_credentials} token of the auth client {@code rozklad-core}, carries the request id of the
 * current work (the shared {@link RestClient.Builder}) and has bounded timeouts.
 * <ul>
 *   <li>{@link #forService} uses the registration {@value #SERVICE_REGISTRATION}: no scope, so the token holds only
 *       the roles {@code SERVICE} and {@code SERVICE_CORE}. A notification or importer that receives it cannot
 *       replay it against the accounts API of auth, which needs the scope {@code accounts.manage}.</li>
 *   <li>{@link #forRegistration} picks another registration; identity uses it for the accounts API.</li>
 * </ul>
 * The token is fetched on the first call (core starts while auth is down) and cached until it expires; a 401 or
 * 403 from the called service forgets it, so the next call gets a new one. A failed token request surfaces as
 * {@link org.springframework.security.oauth2.core.OAuth2AuthorizationException}, a timeout or a refused connection
 * as {@link org.springframework.web.client.ResourceAccessException}: callers map both to their own 503 problem.
 * The token never depends on the user of the current request.
 * <p>
 * Every client owns a JDK {@link HttpClient} (a selector thread and a connection pool). {@link #notification()} and
 * {@link #importer()} build theirs once and return the same instance on every call; {@link #forService} and
 * {@link #forRegistration} build a new one each time, so call them once per bean (in its constructor or a
 * {@code @Bean} method) and keep the result, never per request.
 */
@Component
@EnableConfigurationProperties(ServicesProperties.class)
public class ServiceRestClients {

    /** Registration id in {@code spring.security.oauth2.client.registration.*} of {@link #forService}. */
    public static final String SERVICE_REGISTRATION = "rozklad-core-service";
    /** Opening a connection to a service in the same network never needs longer than this. */
    static final Duration MAX_CONNECT_TIMEOUT = Duration.ofSeconds(5);

    // токен сервісного акаунта не залежить від користувача запиту: один принципал на всі виклики
    private static final Authentication CORE_PRINCIPAL = new AnonymousAuthenticationToken("rozklad-core",
            "rozklad-core", List.of(new SimpleGrantedAuthority("ROLE_SERVICE")));

    private final RestClient.Builder builder;
    private final ClientRegistrationRepository registrations;
    private final OAuth2AuthorizedClientService authorizedClients;
    private final OAuth2AuthorizedClientManager tokens;
    private final ServicesProperties properties;
    /** The default clients, built on first use (core starts without asking for any of them). */
    private volatile RestClient notification;
    private volatile RestClient importer;

    public ServiceRestClients(RestClient.Builder builder, ClientRegistrationRepository registrations,
                              OAuth2AuthorizedClientService authorizedClients, ServicesProperties properties) {
        this.builder = builder;
        this.registrations = registrations;
        this.authorizedClients = authorizedClients;
        this.properties = properties;
        // власний менеджер: не перетинається з токенами користувачів ресурсного сервера
        var manager = new AuthorizedClientServiceOAuth2AuthorizedClientManager(registrations, authorizedClients);
        manager.setAuthorizedClientProvider(OAuth2AuthorizedClientProviderBuilder.builder().clientCredentials().build());
        this.tokens = manager;
    }

    /**
     * A new client of another service with a {@code SERVICE_CORE} token; build it once per bean and keep it.
     *
     * @param baseUrl absolute http(s) URL, for example {@link ServicesProperties#notificationUrl()}
     * @param timeout read timeout of one call; connecting gets at most {@link #MAX_CONNECT_TIMEOUT}
     */
    public RestClient forService(URI baseUrl, Duration timeout) {
        return forRegistration(SERVICE_REGISTRATION, baseUrl, connectTimeout(timeout), timeout);
    }

    /** {@link #forService(URI, Duration)} for a URL in text form. */
    public RestClient forService(String baseUrl, Duration timeout) {
        return forService(parse(baseUrl), timeout);
    }

    /** The shared client of notification with the default timeout of {@code app.services.timeout}. */
    public RestClient notification() {
        RestClient client = notification;
        if (client == null) {
            synchronized (this) {
                client = notification;
                if (client == null) {
                    client = forService(properties.notificationUrl(), properties.timeout());
                    notification = client;
                }
            }
        }
        return client;
    }

    /** The shared client of the importer with the default timeout of {@code app.services.timeout}. */
    public RestClient importer() {
        RestClient client = importer;
        if (client == null) {
            synchronized (this) {
                client = importer;
                if (client == null) {
                    client = forService(properties.importerUrl(), properties.timeout());
                    importer = client;
                }
            }
        }
        return client;
    }

    /**
     * A new client with the token of another registration; build it once per bean and keep it. {@code interceptors} run before the token is added, in the
     * given order (for example an audit header).
     *
     * @throws IllegalStateException    when the registration is not configured (fails at startup, not on a call)
     * @throws IllegalArgumentException for a relative or non-http URL or a non-positive timeout
     */
    public RestClient forRegistration(String registrationId, URI baseUrl, Duration connectTimeout,
                                      Duration readTimeout, ClientHttpRequestInterceptor... interceptors) {
        Objects.requireNonNull(registrationId, "registrationId");
        if (registrations.findByRegistrationId(registrationId) == null) {
            throw new IllegalStateException("OAuth2 client registration '" + registrationId + "' is not configured "
                    + "(spring.security.oauth2.client.registration." + registrationId + ")");
        }
        URI base = requireHttp(baseUrl);
        requirePositive(connectTimeout, "connectTimeout");
        requirePositive(readTimeout, "readTimeout");

        var token = new OAuth2ClientHttpRequestInterceptor(tokens);
        token.setClientRegistrationIdResolver(request -> registrationId);
        token.setPrincipalResolver(request -> CORE_PRINCIPAL);
        // 401/403 від сервісу: забути токен, наступний виклик отримає новий
        token.setAuthorizationFailureHandler(
                OAuth2ClientHttpRequestInterceptor.authorizationFailureHandler(authorizedClients));

        var requestFactory = new JdkClientHttpRequestFactory(HttpClient.newBuilder()
                // без спроби h2c-апгрейду: великі тіла (DOCX на конвертацію) ідуть одним запитом HTTP/1.1
                .version(HttpClient.Version.HTTP_1_1)
                .connectTimeout(connectTimeout)
                .build());
        requestFactory.setReadTimeout(readTimeout);

        RestClient.Builder client = builder.clone()
                .baseUrl(base.toString())
                .requestFactory(requestFactory);
        for (ClientHttpRequestInterceptor interceptor : interceptors) {
            client.requestInterceptor(Objects.requireNonNull(interceptor, "interceptor"));
        }
        return client.requestInterceptor(token).build();
    }

    static Duration connectTimeout(Duration timeout) {
        requirePositive(timeout, "timeout");
        return timeout.compareTo(MAX_CONNECT_TIMEOUT) < 0 ? timeout : MAX_CONNECT_TIMEOUT;
    }

    private static URI parse(String baseUrl) {
        if (baseUrl == null || baseUrl.isBlank()) {
            throw new IllegalArgumentException("the base URL of a service is empty");
        }
        return URI.create(baseUrl.strip());
    }

    private static URI requireHttp(URI baseUrl) {
        Objects.requireNonNull(baseUrl, "baseUrl");
        String scheme = baseUrl.getScheme();
        if (!baseUrl.isAbsolute() || baseUrl.getHost() == null
                || !("http".equalsIgnoreCase(scheme) || "https".equalsIgnoreCase(scheme))) {
            throw new IllegalArgumentException("the base URL of a service must be an absolute http(s) URL: " + baseUrl);
        }
        return baseUrl;
    }

    private static void requirePositive(Duration duration, String name) {
        if (duration == null || duration.isNegative() || duration.isZero()) {
            throw new IllegalArgumentException(name + " must be positive: " + duration);
        }
    }
}
