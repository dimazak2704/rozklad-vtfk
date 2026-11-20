package ua.vtc.rozklad.core.reports.internal;

import static org.assertj.core.api.Assertions.assertThat;

import java.net.URI;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Import;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.context.junit.jupiter.SpringJUnitConfig;
import tools.jackson.databind.json.JsonMapper;
import ua.vtc.rozklad.core.calendar.CalendarQueries;
import ua.vtc.rozklad.core.catalog.CatalogQueries;
import ua.vtc.rozklad.core.contingent.ContingentQueries;
import ua.vtc.rozklad.core.reports.ReportCatalog;
import ua.vtc.rozklad.core.reports.ReportJobPageRepository;
import ua.vtc.rozklad.core.reports.ReportJobRepository;
import ua.vtc.rozklad.core.reports.ReportSignatorySetRepository;
import ua.vtc.rozklad.core.shared.http.ServiceRestClients;
import ua.vtc.rozklad.core.shared.http.ServicesProperties;
import ua.vtc.rozklad.core.shared.sse.SseAfterCommit;

/**
 * The module's beans wire together without a database (a regression guard: the catalogue is made of the builders,
 * so no builder may depend on the catalogue, directly or through another bean; {@link PdfClient} is built through
 * its Spring constructor, the one the full context uses).
 */
@SpringJUnitConfig(ReportsWiringTest.Beans.class)
class ReportsWiringTest {

    @MockitoBean
    private CatalogQueries catalogQueries;

    @MockitoBean
    private CalendarQueries calendarQueries;

    @MockitoBean
    private ContingentQueries contingentQueries;

    @MockitoBean
    private ReportJobRepository jobRepository;

    @MockitoBean
    private ReportJobPageRepository pageRepository;

    @MockitoBean
    private ReportSignatorySetRepository signatoryRepository;

    @MockitoBean
    private ServiceRestClients serviceRestClients;

    @MockitoBean
    private SseAfterCommit sse;

    @Autowired
    private ReportCatalog catalog;

    @Autowired
    private DocumentJobService jobs;

    @Autowired
    private SignatoryService signatories;

    @Autowired
    private PdfClient pdfClient;

    @Test
    void theModuleWiresAndListsTheRoster() {
        assertThat(catalog.find(GroupRosterBuilder.KIND)).isPresent();
        assertThat(jobs).isNotNull();
        assertThat(signatories).isNotNull();
        assertThat(pdfClient).isNotNull();
    }

    @Configuration(proxyBeanMethods = false)
    @Import({ReportCatalogService.class, GroupRosterBuilder.class, SignatoryReader.class, SignatoryService.class,
            ReportAccess.class, PdfClient.class, DocumentRenderer.class, DocumentStore.class, DocumentJobService.class})
    static class Beans {

        @Bean
        Clock clock() {
            return Clock.fixed(Instant.parse("2026-11-20T08:00:00Z"), ZoneId.of("Europe/Kyiv"));
        }

        @Bean
        ServicesProperties servicesProperties() {
            return new ServicesProperties(URI.create("http://notification.test"), URI.create("http://importer.test"),
                    Duration.ofSeconds(10));
        }

        @Bean
        JsonMapper jsonMapper() {
            return JsonMapper.builder().build();
        }

        @Bean
        ReportsProperties reportsProperties() {
            return new ReportsProperties(Duration.ofDays(7), 1, 1, Duration.ofSeconds(5), Duration.ofMinutes(15));
        }
    }
}
