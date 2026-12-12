package ua.vtc.rozklad.auth.google;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Instant;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.springframework.security.oauth2.core.oidc.OidcIdToken;

/** The {@code picture} claim of the ID token is the only source of an avatar URL. */
class GoogleIdentityPictureTest {

    @Test
    void thePictureClaimIsCarriedTrimmed() {
        GoogleIdentity identity = GoogleIdentity.of(token(Map.of("sub", "1", "email", "a@vtc.vn.ua",
                "email_verified", true, "picture", " https://lh3.googleusercontent.com/a/ACg8oc=s96-c ")));

        assertThat(identity.picture()).isEqualTo("https://lh3.googleusercontent.com/a/ACg8oc=s96-c");
    }

    @Test
    void aMissingOrBlankPictureIsNull() {
        assertThat(GoogleIdentity.of(token(Map.of("sub", "1"))).picture()).isNull();
        assertThat(GoogleIdentity.of(token(Map.of("sub", "1", "picture", "  "))).picture()).isNull();
        assertThat(new GoogleIdentity("1", "a@vtc.vn.ua", true, null).picture()).isNull();
    }

    private static OidcIdToken token(Map<String, Object> claims) {
        return new OidcIdToken("token", Instant.now(), Instant.now().plusSeconds(60), claims);
    }
}
