package ua.vtc.rozklad.core.classroom.internal;

import jakarta.validation.constraints.NotNull;
import java.net.URI;
import java.time.Duration;
import java.util.Locale;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;
import org.springframework.validation.annotation.Validated;
import ua.vtc.rozklad.core.classroom.ClassroomProvider;

/**
 * {@code app.classroom.*} (compose: {@code CLASSROOM_PROVIDER}, {@code CLASSROOM_DOMAIN},
 * {@code CLASSROOM_SA_KEY_FILE}, {@code CLASSROOM_ADMIN_EMAIL}).
 *
 * @param provider       {@code fake} (default: the stand and the tests, «демо-Classroom»), {@code domain} or
 *                       {@code teacher}; the admin may pick another ready one in the settings
 * @param domain         the college's Google Workspace domain (for example {@code college.edu.ua}); the domain
 *                       provider acts only for e-mails in it
 * @param saKeyFile      path to the JSON key of the service account with domain-wide delegation (mounted read-only,
 *                       never in the repository)
 * @param adminEmail     a Workspace admin the domain provider impersonates to add curators as co-teachers directly;
 *                       empty: curators get an invitation from the course owner
 * @param apiUrl         Classroom API base URL (tests point it at a local server)
 * @param tokenUrl       Google's OAuth token endpoint (the JWT audience too)
 * @param authUrl        auth's internal API ({@code AUTH_INTERNAL_URL}): the teacher provider asks it for the
 *                       teacher's access token
 * @param timeout        read timeout of one Google or auth call
 * @param convertTimeout read timeout of the PDF conversion of the curator's list (notification's LibreOffice)
 */
@Validated
@ConfigurationProperties("app.classroom")
public record ClassroomProperties(
        @NotNull @DefaultValue("fake") String provider,
        String domain,
        String saKeyFile,
        String adminEmail,
        @NotNull @DefaultValue("https://classroom.googleapis.com") URI apiUrl,
        @NotNull @DefaultValue("https://oauth2.googleapis.com/token") URI tokenUrl,
        @NotNull @DefaultValue("http://localhost:8085/auth/internal") URI authUrl,
        @NotNull @DefaultValue("15s") Duration timeout,
        @NotNull @DefaultValue("200s") Duration convertTimeout) {

    public ClassroomProperties {
        domain = blankToNull(domain);
        saKeyFile = blankToNull(saKeyFile);
        adminEmail = blankToNull(adminEmail);
        domain = domain == null ? null : domain.toLowerCase(Locale.ROOT);
    }

    /** The configured provider; an unknown value fails the start. */
    public ClassroomProvider configuredProvider() {
        return ClassroomProvider.parse(provider);
    }

    /** The domain provider can run: a domain and a key file are set. */
    public boolean domainConfigured() {
        return domain != null && saKeyFile != null;
    }

    /** {@code email} belongs to the college's Workspace domain. */
    public boolean inDomain(String email) {
        if (domain == null || email == null) {
            return false;
        }
        int at = email.lastIndexOf('@');
        return at > 0 && email.substring(at + 1).toLowerCase(Locale.ROOT).equals(domain);
    }

    private static String blankToNull(String value) {
        return value == null || value.isBlank() ? null : value.strip();
    }
}
