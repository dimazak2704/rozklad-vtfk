package ua.vtc.rozklad.core.shared.http;

import java.net.URI;
import java.net.http.HttpClient;
import java.time.Duration;
import java.util.Objects;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestClient;

/**
 * Clients of public APIs outside the college's own services (Google Classroom and Google's OAuth token endpoint),
 * the counterpart of {@link ServiceRestClients} for calls that must not carry core's service token. A client here
 * adds no credentials and no internal headers (the request id stays inside the college's network): the caller sets
 * the {@code Authorization} header it got from the external provider. Timeouts are bounded like every outbound call
 * (ROADMAP §5.4: outbound HTTP only through {@code shared.http}).
 * <p>
 * Every call builds a new JDK {@link HttpClient}: call it once per bean and keep the result, never per request.
 */
@Component
public class ExternalRestClients {

    /**
     * A new client of an external HTTPS API; build it once per bean and keep it.
     *
     * @param baseUrl absolute http(s) URL (tests use a local http server)
     * @param timeout read timeout of one call; connecting gets at most {@link ServiceRestClients#MAX_CONNECT_TIMEOUT}
     * @throws IllegalArgumentException for a relative or non-http URL or a non-positive timeout
     */
    public RestClient forExternal(URI baseUrl, Duration timeout) {
        Objects.requireNonNull(baseUrl, "baseUrl");
        String scheme = baseUrl.getScheme();
        if (!baseUrl.isAbsolute() || baseUrl.getHost() == null
                || !("http".equalsIgnoreCase(scheme) || "https".equalsIgnoreCase(scheme))) {
            throw new IllegalArgumentException("the base URL of an external API must be an absolute http(s) URL: "
                    + baseUrl);
        }
        Duration connect = ServiceRestClients.connectTimeout(timeout);
        var requestFactory = new JdkClientHttpRequestFactory(HttpClient.newBuilder()
                .version(HttpClient.Version.HTTP_1_1)
                .connectTimeout(connect)
                .followRedirects(HttpClient.Redirect.NEVER)
                .build());
        requestFactory.setReadTimeout(timeout);
        // свіжий builder, не спільний: без X-Request-Id та інших внутрішніх заголовків
        return RestClient.builder()
                .baseUrl(baseUrl.toString())
                .requestFactory(requestFactory)
                .build();
    }
}
