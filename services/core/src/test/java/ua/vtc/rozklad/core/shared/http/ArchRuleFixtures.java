package ua.vtc.rozklad.core.shared.http;

import java.net.http.HttpClient;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.web.client.RestClient;

/** Test-only class for {@code ArchitectureRulesViolationTest}: {@code shared.http} may build clients. */
final class ArchRuleFixtures {

    private ArchRuleFixtures() {
    }

    static final class BuildsClients {
        RestClient client() {
            return RestClient.builder()
                    .requestFactory(new JdkClientHttpRequestFactory(HttpClient.newHttpClient()))
                    .build();
        }
    }
}
