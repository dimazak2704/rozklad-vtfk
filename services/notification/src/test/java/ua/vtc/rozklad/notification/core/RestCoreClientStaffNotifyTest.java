package ua.vtc.rozklad.notification.core;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.content;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.method;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.requestTo;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withServerError;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withSuccess;

import java.io.IOException;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpMethod;
import org.springframework.http.MediaType;
import org.springframework.test.web.client.MockRestServiceServer;
import org.springframework.web.client.RestClient;
import ua.vtc.rozklad.notification.config.ServiceUrlsProperties;
import ua.vtc.rozklad.notification.core.StaffNotifyDtos.CuratorAlert;
import ua.vtc.rozklad.notification.core.StaffNotifyDtos.CuratorDigests;
import ua.vtc.rozklad.notification.core.StaffNotifyDtos.GroupDigest;
import ua.vtc.rozklad.notification.core.StaffNotifyDtos.PendingPair;
import ua.vtc.rozklad.notification.core.StaffNotifyDtos.PendingPairs;

/**
 * Core's staff notify reads (lane 3-3a) on the shared contract fixtures in {@code testdata/contracts/notify/}: the
 * pairs waiting for the roll call, the curators' summaries and the acknowledgement of told alerts.
 */
class RestCoreClientStaffNotifyTest {

    private static final String CORE = "http://core:8081";
    private static final UUID COLUMN = UUID.fromString("c0000000-0000-4000-8000-000000000331");
    private static final UUID ACCOUNT = UUID.fromString("ac000000-0000-4000-8000-000000000331");
    private static final UUID ALERT = UUID.fromString("a1e00000-0000-4000-8000-000000000001");

    private final RestClient.Builder service = RestClient.builder().baseUrl(CORE);
    private final MockRestServiceServer server = MockRestServiceServer.bindTo(service).build();
    private final RestCoreClient client = new RestCoreClient(service.build(), RestClient.builder(),
            new ServiceUrlsProperties(URI.create(CORE), URI.create("http://importer:8083"),
                    URI.create("http://localhost:5180")));

    @Test
    void readsThePendingPairsFixture() throws IOException {
        server.expect(requestTo(CORE + "/api/internal/notify/journal/pending?since=2026-11-20T06:00:00Z"))
                .andExpect(method(HttpMethod.GET))
                .andRespond(withSuccess(fixture("journal-pending.json"), MediaType.APPLICATION_JSON));

        PendingPairs pending = client.journalPending(Instant.parse("2026-11-20T06:00:00Z"));

        assertThat(pending.pairs()).singleElement().satisfies(pair -> {
            assertThat(pair.columnId()).isEqualTo(COLUMN);
            assertThat(pair.date()).isEqualTo(LocalDate.of(2026, 11, 20));
            assertThat(pair.pair()).isEqualTo(1);
            assertThat(pair.endsAt()).isEqualTo(Instant.parse("2026-11-20T07:50:00Z"));
            assertThat(pair.subgroupNumber()).isZero();
            assertThat(pair.group().code()).isEqualTo("4КІ1");
            assertThat(pair.discipline().label()).isEqualTo("СТП");
            assertThat(pair.teacher().accountId()).isEqualTo(ACCOUNT);
        });
        server.verify();
    }

    @Test
    void readsTheCuratorDigestsFixture() throws IOException {
        server.expect(requestTo(CORE + "/api/internal/notify/curator/digests?date=2026-11-20&alertsOnly=false"))
                .andExpect(method(HttpMethod.GET))
                .andRespond(withSuccess(fixture("curator-digests.json"), MediaType.APPLICATION_JSON));

        CuratorDigests digests = client.curatorDigests(LocalDate.of(2026, 11, 20), false);

        GroupDigest group = digests.groups().getFirst();
        assertThat(group.curator().accountId()).isEqualTo(ACCOUNT);
        assertThat(group.absences().students()).isEqualTo(1);
        assertThat(group.absences().unexcusedHours()).isEqualTo(2);
        assertThat(group.absences().rows().getFirst().student().shortName()).isEqualTo("Тестенко О.");
        assertThat(group.grades().unsatisfactory()).isEqualTo(1);
        assertThat(group.emptyDay()).isFalse();
        CuratorAlert alert = group.alerts().getFirst();
        assertThat(alert.id()).isEqualTo(ALERT);
        assertThat(alert.critical()).isFalse();
        assertThat(alert.period()).isEqualTo("SEMESTER");
        assertThat(alert.measuredHours()).isEqualTo(22);
        server.verify();
    }

    @Test
    void acknowledgesAlertsAndSkipsAnEmptyCall() throws IOException {
        server.expect(requestTo(CORE + "/api/internal/notify/curator/alerts/ack"))
                .andExpect(method(HttpMethod.POST))
                .andExpect(content().json("{\"ids\":[\"" + ALERT + "\"]}"))
                .andRespond(withSuccess(fixture("curator-alerts-ack.json"), MediaType.APPLICATION_JSON));

        assertThat(client.ackCuratorAlerts(List.of(ALERT))).isEqualTo(1);
        assertThat(client.ackCuratorAlerts(List.of())).isZero();
        server.verify();
    }

    @Test
    void aServerErrorIsAnUnavailableUpstream() {
        server.expect(requestTo(CORE + "/api/internal/notify/journal/pending?since=2026-11-20T06:00:00Z"))
                .andRespond(withServerError());

        assertThatThrownBy(() -> client.journalPending(Instant.parse("2026-11-20T06:00:00Z")))
                .isInstanceOf(UpstreamUnavailableException.class);
    }

    @Test
    void absentListsReadAsEmpty() {
        assertThat(new PendingPairs(null, null, null).pairs()).isEmpty();
        assertThat(new CuratorDigests(null, null, true, null).groups()).isEmpty();
        GroupDigest bare = new GroupDigest(null, null, null, null, null);
        assertThat(bare.emptyDay()).isTrue();
        assertThat(new PendingPair(COLUMN, null, null, 1, null, null, 0, false, null,
                new StaffNotifyDtos.Discipline(null, " ", "Повна назва"), null).discipline().label())
                .isEqualTo("Повна назва");
    }

    private static String fixture(String name) throws IOException {
        String path = "testdata/contracts/notify/" + name;
        Path dir = Path.of("").toAbsolutePath();
        while (dir != null && !Files.exists(dir.resolve(path))) {
            dir = dir.getParent();
        }
        assertThat(dir).as("contract fixture " + path).isNotNull();
        return Files.readString(dir.resolve(path), StandardCharsets.UTF_8);
    }
}
