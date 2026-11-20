package ua.vtc.rozklad.core.identity.internal;

import jakarta.validation.constraints.NotNull;
import java.net.URI;
import java.time.Duration;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.client.ClientHttpRequestInterceptor;
import org.springframework.validation.annotation.Validated;
import org.springframework.web.client.RestClient;
import ua.vtc.rozklad.core.shared.http.ServiceRestClients;

/**
 * The HTTP client of {@link AuthServiceIdentityProvider}, made by {@link ServiceRestClients}: base URL of the
 * internal accounts API, timeouts (5 s connect, 15 s read) and a {@code client_credentials} token of the
 * registration {@value #REGISTRATION_ID} (client {@code rozklad-core}, scope {@code accounts.manage}). Every
 * request carries {@code X-Actor}. The token never depends on the user of the request.
 */
@Configuration(proxyBeanMethods = false)
@EnableConfigurationProperties(AccountsApiConfig.AccountsApiProperties.class)
class AccountsApiConfig {

    static final String REST_CLIENT = "authAccountsRestClient";
    /** Registration id in {@code spring.security.oauth2.client.registration.*}. */
    static final String REGISTRATION_ID = "rozklad-auth-admin";

    @Bean(REST_CLIENT)
    RestClient authAccountsRestClient(ServiceRestClients clients, AccountsApiProperties properties) {
        return clients.forRegistration(REGISTRATION_ID, properties.url(), properties.connectTimeout(),
                properties.readTimeout(), actorHeader());
    }

    /** {@code X-Actor}: the admin of the current request, else {@code rozklad-core}. */
    static ClientHttpRequestInterceptor actorHeader() {
        return (request, body, execution) -> {
            request.getHeaders().set(AuthServiceIdentityProvider.ACTOR_HEADER,
                    AuthServiceIdentityProvider.currentActor());
            return execution.execute(request, body);
        };
    }

    /**
     * {@code app.identity.accounts-api.*}.
     *
     * @param url base URL of the internal API of {@code auth} ({@code AUTH_INTERNAL_URL})
     */
    @Validated
    @ConfigurationProperties("app.identity.accounts-api")
    record AccountsApiProperties(
            @NotNull @DefaultValue("http://localhost:8085/auth/internal") URI url,
            @NotNull @DefaultValue("5s") Duration connectTimeout,
            @NotNull @DefaultValue("15s") Duration readTimeout) {
    }
}
