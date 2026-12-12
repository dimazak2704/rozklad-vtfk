package ua.vtc.rozklad.core.assist.internal;

import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotNull;
import java.time.Duration;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.ConstructorBinding;
import org.springframework.boot.context.properties.bind.DefaultValue;
import org.springframework.validation.annotation.Validated;

/**
 * {@code app.assist.*}: how long kept suggestions live, how long one AI call may take and how long the importer's
 * provider mode is cached.
 *
 * @param suggestionTtl    life of a kept suggestion (7 days, ROADMAP §6 V2_700)
 * @param timeout          read timeout of one AI call to the importer: 30 s, above the importer's own assist
 *                         timeout (25 s), because the first call after a deploy pays the cold start of both services
 *                         and the provider's schema compilation (wave 1f measured over 40 s with 10 s here)
 * @param statusTtl        how long a known provider mode is reused
 * @param statusFailureTtl how long an unreachable importer counts as {@code OFF} before asking again
 * @param maxInputChars    largest masked input (JSON characters) sent to the importer
 * @param statusTimeout    read timeout of the provider-mode request (page loads may wait for the first one)
 * @param warmUp           after start-up ask the importer for its mode once in the background, so the service
 *                         token, the connection and the importer's provider client are ready before the first call
 */
@Validated
@ConfigurationProperties("app.assist")
public record AssistProperties(
        @NotNull @DefaultValue("7d") Duration suggestionTtl,
        @NotNull @DefaultValue("30s") Duration timeout,
        @NotNull @DefaultValue("60s") Duration statusTtl,
        @NotNull @DefaultValue("15s") Duration statusFailureTtl,
        @Min(1000) @DefaultValue("100000") int maxInputChars,
        @NotNull @DefaultValue("5s") Duration statusTimeout,
        @DefaultValue("true") boolean warmUp) {

    @ConstructorBinding
    public AssistProperties {
    }

    /** The settings of wave 0b (tests): status timeout 5 s, no warm-up. */
    public AssistProperties(Duration suggestionTtl, Duration timeout, Duration statusTtl, Duration statusFailureTtl,
                            int maxInputChars) {
        this(suggestionTtl, timeout, statusTtl, statusFailureTtl, maxInputChars, Duration.ofSeconds(5), false);
    }
}
