package ua.vtc.rozklad.core.reports.internal;

import static org.assertj.core.api.Assertions.assertThat;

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
import ua.vtc.rozklad.core.calendar.CalendarQueries;
import ua.vtc.rozklad.core.catalog.CatalogQueries;
import ua.vtc.rozklad.core.contingent.ContingentQueries;
import ua.vtc.rozklad.core.reports.ReportCatalog;
import ua.vtc.rozklad.core.reports.ReportJobPageRepository;
import ua.vtc.rozklad.core.reports.ReportJobRepository;
import ua.vtc.rozklad.core.reports.ReportSignatorySetRepository;
import ua.vtc.rozklad.core.shared.sse.SseAfterCommit;

/**
 * The module's beans wire together without a database (a regression guard: the catalogue is made of the builders,
 * so no builder may depend on the catalogue, directly or through another bean).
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
    private PdfClient pdfClient;

    @MockitoBean
    private SseAfterCommit sse;

    @Autowired
    private ReportCatalog catalog;

    @Autowired
    private DocumentJobService jobs;

    @Autowired
    private SignatoryService signatories;

    @Test
    void theModuleWiresAndListsTheRoster() {
        assertThat(catalog.find(GroupRosterBuilder.KIND)).isPresent();
        assertThat(jobs).isNotNull();
        assertThat(signatories).isNotNull();
    }

    @Configuration(proxyBeanMethods = false)
    @Import({ReportCatalogService.class, GroupRosterBuilder.class, SignatoryReader.class, SignatoryService.class,
            ReportAccess.class, DocumentRenderer.class, DocumentStore.class, DocumentJobService.class})
    static class Beans {

        @Bean
        Clock clock() {
            return Clock.fixed(Instant.parse("2026-11-20T08:00:00Z"), ZoneId.of("Europe/Kyiv"));
        }

        @Bean
        ReportsProperties reportsProperties() {
            return new ReportsProperties(Duration.ofDays(7), 1, 1, Duration.ofSeconds(5), Duration.ofMinutes(15));
        }
    }
}
