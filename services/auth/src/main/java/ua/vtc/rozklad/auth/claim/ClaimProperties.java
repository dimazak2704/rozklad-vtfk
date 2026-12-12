package ua.vtc.rozklad.auth.claim;

import java.time.Duration;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;

/**
 * {@code app.auth.claims.*}: limits of the public claim endpoints (code defaults; no env needed).
 *
 * @param pendingLifetime   how long a code entered on {@code /claim} waits in the session for the Google sign-in
 * @param networkFailures   failed codes from one network ({@code /24}, {@code /64}) within {@code networkWindow}
 *                          after which the network gets 429 (a college NAT shares it, so not too low)
 * @param networkWindow     the window of {@code networkFailures}
 * @param globalFailures    failed codes from all networks within one minute after which everyone gets 429 for a
 *                          while (a distributed guess of 50 bits still needs years at this rate)
 * @param maxTicketLifetime the longest lifetime core may register (DEC-21: 72 h)
 */
@ConfigurationProperties("app.auth.claims")
public record ClaimProperties(
        @DefaultValue("30m") Duration pendingLifetime,
        @DefaultValue("20") int networkFailures,
        @DefaultValue("15m") Duration networkWindow,
        @DefaultValue("200") int globalFailures,
        @DefaultValue("7d") Duration maxTicketLifetime) {
}
