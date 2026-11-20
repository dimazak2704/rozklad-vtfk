package ua.vtc.rozklad.core.assist.internal;

import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotNull;
import java.time.Duration;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;
import org.springframework.validation.annotation.Validated;

/**
 * {@code app.assist.*}: how long kept suggestions live, how long one AI call may take and how long the importer's
 * provider mode is cached.
 *
 * @param suggestionTtl    life of a kept suggestion (7 days, ROADMAP §6 V2_700)
 * @param timeout          read timeout of one call to the importer (10 s, ROADMAP 0b-5b)
 * @param statusTtl        how long a known provider mode is reused
 * @param statusFailureTtl how long an unreachable importer counts as {@code OFF} before asking again
 * @param maxInputChars    largest masked input (JSON characters) sent to the importer
 */
@Validated
@ConfigurationProperties("app.assist")
public record AssistProperties(
        @NotNull @DefaultValue("7d") Duration suggestionTtl,
        @NotNull @DefaultValue("10s") Duration timeout,
        @NotNull @DefaultValue("60s") Duration statusTtl,
        @NotNull @DefaultValue("15s") Duration statusFailureTtl,
        @Min(1000) @DefaultValue("100000") int maxInputChars) {
}
