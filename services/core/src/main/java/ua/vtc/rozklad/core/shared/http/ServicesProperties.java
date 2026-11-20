package ua.vtc.rozklad.core.shared.http;

import jakarta.validation.constraints.NotNull;
import java.net.URI;
import java.time.Duration;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;
import org.springframework.validation.annotation.Validated;

/**
 * {@code app.services.*}: base URLs of the services core calls with its own {@code SERVICE_CORE} token through
 * {@link ServiceRestClients}, and the default read timeout of those calls.
 *
 * @param notificationUrl notification ({@code NOTIFICATION_URL}; compose {@code APP_SERVICES_NOTIFICATION_URL}):
 *                        PDF conversion, binding counts, inbox
 * @param importerUrl     the importer ({@code IMPORTER_URL}; compose {@code APP_SERVICES_IMPORTER_URL}): AI assist
 * @param timeout         read timeout of one call ({@code SERVICES_TIMEOUT})
 */
@Validated
@ConfigurationProperties("app.services")
public record ServicesProperties(
        @NotNull @DefaultValue("http://localhost:8084") URI notificationUrl,
        @NotNull @DefaultValue("http://localhost:8083") URI importerUrl,
        @NotNull @DefaultValue("10s") Duration timeout) {
}
