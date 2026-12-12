package ua.vtc.rozklad.core.assist.internal;

import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import tools.jackson.databind.json.JsonMapper;
import ua.vtc.rozklad.core.shared.http.ServiceRestClients;
import ua.vtc.rozklad.core.shared.http.ServicesProperties;

/**
 * The importer client of assist: its own {@code SERVICE_CORE} clients, one with the AI-call timeout
 * ({@code app.assist.timeout}, 30 s) and one with the short provider-mode timeout ({@code status-timeout}, 5 s).
 */
@Configuration(proxyBeanMethods = false)
@EnableConfigurationProperties(AssistProperties.class)
class AssistConfig {

    @Bean
    ImporterAssistClient importerAssistClient(ServiceRestClients clients, ServicesProperties services,
                                              AssistProperties properties, JsonMapper json) {
        return new ImporterAssistClient(clients.forService(services.importerUrl(), properties.timeout()),
                clients.forService(services.importerUrl(), properties.statusTimeout()), json);
    }
}
