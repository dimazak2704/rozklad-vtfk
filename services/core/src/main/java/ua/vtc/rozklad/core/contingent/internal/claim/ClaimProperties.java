package ua.vtc.rozklad.core.contingent.internal.claim;

import java.time.Duration;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;

/**
 * {@code app.contingent.claims.*} (code defaults, DEC-21).
 *
 * @param lifetime    how long a code works
 * @param emailDomain when set, the Google account that completes a code must be on exactly this domain (auth checks
 *                    the college Workspace domain for students anyway); empty by default
 */
@ConfigurationProperties("app.contingent.claims")
public record ClaimProperties(@DefaultValue("72h") Duration lifetime, String emailDomain) {
}
