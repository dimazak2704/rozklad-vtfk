package ua.vtc.rozklad.auth.google.classroom;

import java.security.MessageDigest;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import org.springframework.security.oauth2.client.registration.ClientRegistration;
import org.springframework.security.oauth2.core.DelegatingOAuth2TokenValidator;
import org.springframework.security.oauth2.core.OAuth2TokenValidator;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.jwt.JwtClaimNames;
import org.springframework.security.oauth2.jwt.JwtClaimValidator;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.security.oauth2.jwt.JwtException;
import org.springframework.security.oauth2.jwt.JwtTimestampValidator;
import org.springframework.security.oauth2.jwt.NimbusJwtDecoder;

/**
 * Checks the ID token of a Classroom consent: signature against the provider's JWK set, issuer, audience = our
 * client id, expiry and the nonce of this very consent. Real Google issues {@code https://accounts.google.com} or
 * {@code accounts.google.com} (both documented); the mock uses its configured issuer.
 */
class ConsentIdTokens {

    static final Set<String> GOOGLE_ISSUERS = Set.of("https://accounts.google.com", "accounts.google.com");

    private final JwtDecoder decoder;

    ConsentIdTokens(ClientRegistration registration, boolean mock) {
        Set<String> issuers = mock ? Set.of(registration.getProviderDetails().getIssuerUri()) : GOOGLE_ISSUERS;
        String clientId = registration.getClientId();
        NimbusJwtDecoder nimbus = NimbusJwtDecoder.withJwkSetUri(registration.getProviderDetails().getJwkSetUri())
                .build();
        OAuth2TokenValidator<Jwt> validator = new DelegatingOAuth2TokenValidator<>(
                new JwtTimestampValidator(),
                new JwtClaimValidator<Object>(JwtClaimNames.ISS, iss -> iss != null && issuers.contains(iss.toString())),
                new JwtClaimValidator<List<String>>(JwtClaimNames.AUD, aud -> aud != null && aud.contains(clientId)));
        nimbus.setJwtValidator(validator);
        this.decoder = nimbus;
    }

    ConsentIdTokens(JwtDecoder decoder) {
        this.decoder = decoder;
    }

    /** The Google identity of a valid token for {@code nonce}; throws {@link GoogleCallException} otherwise. */
    Identity verify(String idToken, String nonce) {
        if (idToken == null) {
            throw new GoogleCallException(GoogleCallException.Kind.REJECTED, "token response without id_token");
        }
        Jwt jwt;
        try {
            jwt = decoder.decode(idToken);
        } catch (JwtException invalid) {
            throw new GoogleCallException(GoogleCallException.Kind.REJECTED, "ID token rejected");
        }
        String claimed = jwt.getClaimAsString("nonce");
        if (claimed == null || !MessageDigest.isEqual(claimed.getBytes(StandardCharsets.UTF_8),
                nonce.getBytes(StandardCharsets.UTF_8))) {
            throw new GoogleCallException(GoogleCallException.Kind.REJECTED, "ID token nonce mismatch");
        }
        String email = jwt.getClaimAsString("email");
        Object verified = jwt.getClaims().get("email_verified");
        String hd = jwt.getClaimAsString("hd");
        return new Identity(jwt.getSubject(),
                email == null ? null : email.strip().toLowerCase(Locale.ROOT),
                Boolean.TRUE.equals(verified) || "true".equals(String.valueOf(verified)),
                hd == null || hd.isBlank() ? null : hd.strip().toLowerCase(Locale.ROOT));
    }

    /** Who consented at Google; {@code hostedDomain} is {@code null} for a personal (consumer) account. */
    record Identity(String subject, String email, boolean emailVerified, String hostedDomain) {
    }
}
