package ua.vtc.rozklad.core.journal.internal.export;

import jakarta.validation.constraints.NotNull;
import java.time.Duration;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;
import org.springframework.validation.annotation.Validated;

/**
 * Settings of the gradebook exports ({@code app.journal.export.*}).
 *
 * @param convertTimeout read timeout of one call to notification's converter: it runs one LibreOffice at a time,
 *                       so a call may wait behind others (the same default as the reports module)
 */
@Validated
@ConfigurationProperties("app.journal.export")
public record GradebookExportProperties(@NotNull @DefaultValue("200s") Duration convertTimeout) {
}
