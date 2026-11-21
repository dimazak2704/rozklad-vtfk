package ua.vtc.rozklad.core.reports.internal;

import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotNull;
import java.time.Duration;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;
import org.springframework.validation.annotation.Validated;

/**
 * {@code app.reports.*}; the defaults are the production values, so no YAML is needed.
 *
 * @param retention      how long a generated document is kept (DEC-42: 7 days)
 * @param workers        background jobs built at the same time
 * @param queueCapacity  jobs waiting for a worker; one more is refused with 503 {@code REPORT_QUEUE_FULL}
 * @param convertTimeout read timeout of one call to notification's converter: it runs one LibreOffice at a time
 *                       (90 s limit each), so a call may wait behind another conversion
 * @param staleAfter     a job still waiting or running after this is failed (its worker died with the process)
 */
@Validated
@ConfigurationProperties("app.reports")
public record ReportsProperties(
        @NotNull @DefaultValue("7d") Duration retention,
        @Min(1) @Max(8) @DefaultValue("2") int workers,
        @Min(1) @Max(200) @DefaultValue("16") int queueCapacity,
        @NotNull @DefaultValue("200s") Duration convertTimeout,
        @NotNull @DefaultValue("15m") Duration staleAfter) {
}
