package ua.vtc.rozklad.notification.core;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.method;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.requestTo;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withResourceNotFound;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withServerError;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withStatus;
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
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.test.web.client.MockRestServiceServer;
import org.springframework.web.client.RestClient;
import ua.vtc.rozklad.notification.config.ServiceUrlsProperties;
import ua.vtc.rozklad.notification.core.StudentNotifyDtos.DigestItem;
import ua.vtc.rozklad.notification.core.StudentNotifyDtos.StudentBotSummary;
import ua.vtc.rozklad.notification.core.StudentNotifyDtos.StudentDigest;
import ua.vtc.rozklad.notification.core.StudentNotifyDtos.SubstitutionStudent;
import ua.vtc.rozklad.notification.core.StudentNotifyDtos.SubstitutionStudents;
import ua.vtc.rozklad.notification.core.StudentNotifyDtos.BotAbsences;

/**
 * Core's student notify reads (lane 2-3b produces them) on the shared contract fixtures in
 * {@code testdata/contracts/notify/}: the digest, the students a substitution reaches and the bot summary.
 */
class RestCoreClientStudentNotifyTest {

    private static final String CORE = "http://core:8081";
    private static final UUID STUDENT = UUID.fromString("5a1d0000-0000-4000-8000-000000000001");
    private static final UUID ACCOUNT = UUID.fromString("ac000000-0000-4000-8000-000000000001");
    private static final UUID CHANGE = UUID.fromString("c4000000-0000-4000-8000-000000000001");
    private static final Instant SINCE = Instant.parse("2026-11-20T08:00:00Z");
    private static final String DIGEST_URL = CORE + "/api/internal/notify/students/" + STUDENT
            + "/digest?since=2026-11-20T08:00:00Z";
    private static final String SUBSTITUTION_URL = CORE + "/api/internal/notify/substitutions/" + CHANGE + "/students";
    private static final String SUMMARY_URL = CORE + "/api/internal/notify/students/" + STUDENT + "/bot-summary";

    private final RestClient.Builder service = RestClient.builder().baseUrl(CORE);
    private final MockRestServiceServer server = MockRestServiceServer.bindTo(service).build();
    private final RestCoreClient client = new RestCoreClient(service.build(), RestClient.builder(),
            new ServiceUrlsProperties(URI.create(CORE), URI.create("http://importer:8083"),
                    URI.create("http://localhost:5180")));

    @Test
    void readsTheDigestFixtureWithTheSinceBound() throws IOException {
        server.expect(requestTo(DIGEST_URL)).andExpect(method(HttpMethod.GET))
                .andRespond(withSuccess(fixture("student-digest.json"), MediaType.APPLICATION_JSON));

        StudentDigest digest = client.studentDigest(STUDENT, SINCE).orElseThrow();

        assertThat(digest.studentId()).isEqualTo(STUDENT);
        assertThat(digest.accountId()).isEqualTo(ACCOUNT);
        assertThat(digest.groupCode()).isEqualTo("4КІ1");
        assertThat(digest.entryCount()).isEqualTo(2);
        assertThat(digest.items()).hasSize(2);
        DigestItem grade = digest.items().getFirst();
        assertThat(grade.disciplineName()).isEqualTo("Сучасні технології проєктування");
        assertThat(grade.value()).isEqualTo("5");
        assertThat(grade.lessonDate()).isEqualTo(LocalDate.of(2026, 11, 20));
        assertThat(grade.changedAt()).isEqualTo(Instant.parse("2026-11-20T09:40:00Z"));
        assertThat(grade.absence()).isFalse();
        assertThat(digest.items().get(1).value()).isEqualTo("н");
        assertThat(digest.items().get(1).excused()).isFalse();
        assertThat(digest.items().get(1).absence()).isTrue();
        server.verify();
    }

    @Test
    void readsTheSubstitutionStudentsFixture() throws IOException {
        server.expect(requestTo(SUBSTITUTION_URL)).andExpect(method(HttpMethod.GET))
                .andRespond(withSuccess(fixture("substitution-students.json"), MediaType.APPLICATION_JSON));

        SubstitutionStudents reached = client.substitutionStudents(CHANGE).orElseThrow();

        assertThat(reached.changeId()).isEqualTo(CHANGE);
        assertThat(reached.date()).isEqualTo(LocalDate.of(2026, 11, 20));
        assertThat(reached.subgroupNumber()).isEqualTo(1);
        assertThat(reached.status()).isEqualTo("APPLIED");
        assertThat(reached.students()).hasSize(1).first().isEqualTo(new SubstitutionStudent(STUDENT, ACCOUNT));
    }

    @Test
    void readsTheBotSummaryFixture() throws IOException {
        server.expect(requestTo(SUMMARY_URL)).andExpect(method(HttpMethod.GET))
                .andRespond(withSuccess(fixture("student-bot-summary.json"), MediaType.APPLICATION_JSON));

        StudentBotSummary summary = client.studentBotSummary(STUDENT).orElseThrow();

        assertThat(summary.groupCode()).isEqualTo("4КІ1");
        assertThat(summary.lessons()).hasSize(1);
        assertThat(summary.lessons().getFirst().changed()).isTrue();
        assertThat(summary.lessons().getFirst().startsAt()).isEqualTo(java.time.LocalTime.of(9, 50));
        assertThat(summary.grades().getFirst().average()).isEqualByComparingTo("4.33");
        assertThat(summary.grades().getFirst().lastControlPeriod()).isEqualByComparingTo("4");
        assertThat(summary.absences()).isEqualTo(new BotAbsences(2, 4, 2, 2));
    }

    @Test
    void additiveFieldsAndMissingListsDoNotBreakTheReads() {
        server.expect(requestTo(DIGEST_URL)).andRespond(withSuccess("""
                {"studentId":"%s","accountId":null,"since":"2026-11-20T08:00:00Z","newField":"x"}""".formatted(STUDENT),
                MediaType.APPLICATION_JSON));
        server.expect(requestTo(SUBSTITUTION_URL)).andRespond(withSuccess("""
                {"changeId":"%s","date":"2026-11-20","subgroup":2}""".formatted(CHANGE), MediaType.APPLICATION_JSON));

        assertThat(client.studentDigest(STUDENT, SINCE).orElseThrow().items()).isEmpty();
        assertThat(client.substitutionStudents(CHANGE).orElseThrow().students()).isEqualTo(List.of());
    }

    @Test
    void notFoundIsEmptyAndOtherFailuresStayErrors() {
        server.expect(requestTo(DIGEST_URL)).andRespond(withResourceNotFound());
        server.expect(requestTo(SUBSTITUTION_URL)).andRespond(withResourceNotFound());
        server.expect(requestTo(SUMMARY_URL)).andRespond(withResourceNotFound());
        server.expect(requestTo(DIGEST_URL)).andRespond(withStatus(HttpStatus.FORBIDDEN));
        server.expect(requestTo(SUBSTITUTION_URL)).andRespond(withServerError());

        assertThat(client.studentDigest(STUDENT, SINCE)).isEmpty();
        assertThat(client.substitutionStudents(CHANGE)).isEmpty();
        assertThat(client.studentBotSummary(STUDENT)).isEmpty();
        assertThatThrownBy(() -> client.studentDigest(STUDENT, SINCE)).isInstanceOf(UpstreamRejectedException.class);
        assertThatThrownBy(() -> client.substitutionStudents(CHANGE))
                .isInstanceOf(UpstreamUnavailableException.class);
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
