package ua.vtc.rozklad.core.assist.internal;

import java.time.Clock;
import org.springframework.context.ApplicationContext;
import org.springframework.web.client.RestClient;
import tools.jackson.databind.json.JsonMapper;
import ua.vtc.rozklad.core.assist.AssistFacade;
import ua.vtc.rozklad.core.assist.AssistSuggestionRepository;
import ua.vtc.rozklad.core.contingent.ContingentQueries;

/** The real assist facade (masking, deny-list, HTTP client) against an importer the test runs itself. */
public final class AssistTestAccess {

    private AssistTestAccess() {
    }

    public static AssistFacade facade(ApplicationContext context, String importerBaseUrl) {
        JsonMapper json = context.getBean(JsonMapper.class);
        Clock clock = context.getBean(Clock.class);
        AssistProperties properties = context.getBean(AssistProperties.class);
        ImporterAssistClient client = new ImporterAssistClient(RestClient.builder().baseUrl(importerBaseUrl).build(),
                json);
        return new AssistService(context.getBean(PurposeSettingsService.class),
                new ProviderStatus(client, properties, clock), client, context.getBean(ContingentQueries.class),
                context.getBean(AssistSuggestionRepository.class), properties, json, clock);
    }
}
