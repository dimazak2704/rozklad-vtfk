package ua.vtc.rozklad.auth.google.classroom;

import jakarta.validation.constraints.NotNull;
import java.time.Duration;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;
import org.springframework.validation.annotation.Validated;

/**
 * {@code app.auth.google.classroom.*}: the teacher's own Google grant for Classroom (diploma I-01, ROADMAP 3-8c).
 *
 * @param tokenKey         AES-256 key that encrypts refresh tokens at rest ({@code GOOGLE_CLASSROOM_TOKEN_KEY}):
 *                         base64 of exactly 32 bytes ({@code openssl rand -base64 32}). Empty: a fixed development
 *                         key with an http issuer, the feature off with an https one ({@link GrantCipher})
 * @param previousTokenKey the key before a rotation ({@code GOOGLE_CLASSROOM_TOKEN_KEY_PREVIOUS}): still opens old
 *                         rows, every new or renewed grant is sealed with {@code tokenKey}
 * @param revocationUri    Google's revocation endpoint; an override is honoured only with the Google mock
 * @param consentTtl       how long a started consent may take before its callback is refused
 * @param timeout          one call to Google (code exchange, refresh, revocation)
 */
@Validated
@ConfigurationProperties("app.auth.google.classroom")
public record ClassroomGrantProperties(
        String tokenKey,
        String previousTokenKey,
        String revocationUri,
        @NotNull @DefaultValue("10m") Duration consentTtl,
        @NotNull @DefaultValue("5s") Duration timeout) {

    /** Google's documented revocation endpoint. */
    public static final String GOOGLE_REVOCATION_URI = "https://oauth2.googleapis.com/revoke";
}
