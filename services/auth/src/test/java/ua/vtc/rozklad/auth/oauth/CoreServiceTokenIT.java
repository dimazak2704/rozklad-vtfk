package ua.vtc.rozklad.auth.oauth;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.List;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import tools.jackson.databind.JsonNode;
import ua.vtc.rozklad.auth.support.AuthIntegrationTest;
import ua.vtc.rozklad.auth.support.Browser;
import ua.vtc.rozklad.auth.support.Browsers;
import ua.vtc.rozklad.auth.support.OidcClient;

/**
 * The tokens of {@code rozklad-core} (diploma ROADMAP §5.4): both carry the roles {@code SERVICE} and
 * {@code SERVICE_CORE}, so notification and the importer accept core; only the one asked with the scope
 * {@code accounts.manage} opens the accounts API, so the scopeless token core sends to other services cannot be
 * replayed against auth.
 */
@AuthIntegrationTest
class CoreServiceTokenIT {

    @Autowired
    private Browsers browsers;

    @Test
    void theServiceTokenOfCoreCarriesItsRolesAndNoScope() {
        Browser core = browsers.open();
        JsonNode claims = OidcClient.jwtPart(OidcClient.serviceToken(core, "rozklad-core",
                AuthIntegrationTest.CORE_SECRET, null), 1);

        assertThat(claims.path("sub").asString()).isEqualTo("rozklad-core");
        assertThat(claims.path("preferred_username").asString()).isEqualTo("service-account-rozklad-core");
        assertThat(strings(claims.path("roles"))).containsExactly("SERVICE", "SERVICE_CORE");
        assertThat(strings(claims.path("aud"))).containsExactlyInAnyOrder("rozklad-core", "rozklad-api");
        assertThat(claims.has("scope")).as("scope claim of %s", claims).isFalse();
    }

    @Test
    void theAccountsTokenKeepsItsScopeAndGetsTheSameRoles() {
        JsonNode claims = OidcClient.jwtPart(OidcClient.serviceToken(browsers.open(), "rozklad-core",
                AuthIntegrationTest.CORE_SECRET, "accounts.manage"), 1);

        assertThat(strings(claims.path("roles"))).containsExactly("SERVICE", "SERVICE_CORE");
        assertThat(claims.path("scope").isArray() ? strings(claims.path("scope"))
                : List.of(claims.path("scope").asString().split(" "))).containsExactly("accounts.manage");
    }

    @Test
    void theScopelessTokenCannotReachTheAccountsApi() {
        Browser core = browsers.open();
        String scopeless = OidcClient.serviceToken(core, "rozklad-core", AuthIntegrationTest.CORE_SECRET, null);

        assertThat(core.get("/auth/internal/accounts?username=admin", "Authorization", "Bearer " + scopeless)
                .statusCode()).isEqualTo(403);
    }

    private static List<String> strings(JsonNode array) {
        return array.valueStream().map(JsonNode::asString).toList();
    }
}
