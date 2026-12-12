package ua.vtc.rozklad.core.curator.web;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyBoolean;
import static org.mockito.BDDMockito.given;
import static org.mockito.BDDMockito.then;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.test.context.bean.override.convention.TestBean;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import ua.vtc.rozklad.core.curator.AbsenceLevel;
import ua.vtc.rozklad.core.curator.internal.CuratorDigestService;
import ua.vtc.rozklad.core.curator.internal.CuratorNotifyDtos.AlertDto;
import ua.vtc.rozklad.core.curator.internal.CuratorNotifyDtos.CuratorDigestsDto;
import ua.vtc.rozklad.core.curator.internal.CuratorNotifyDtos.CuratorDto;
import ua.vtc.rozklad.core.curator.internal.CuratorNotifyDtos.DayAbsencesDto;
import ua.vtc.rozklad.core.curator.internal.CuratorNotifyDtos.DayGradesDto;
import ua.vtc.rozklad.core.curator.internal.CuratorNotifyDtos.GroupDigestDto;
import ua.vtc.rozklad.core.curator.internal.CuratorNotifyDtos.GroupDto;
import ua.vtc.rozklad.core.curator.internal.CuratorNotifyDtos.StudentDayDto;
import ua.vtc.rozklad.core.curator.internal.CuratorNotifyDtos.StudentDto;
import ua.vtc.rozklad.core.curator.internal.CuratorNotifyDtos.StudentGradesDto;
import ua.vtc.rozklad.core.support.TestJwts;
import ua.vtc.rozklad.core.support.WebSliceTestConfiguration;

/**
 * Contracts of the curator's internals for notification (lane 3-3a): the digests answer is exactly the shared
 * fixture, the date and the ack body are validated, only the notification service may call them.
 */
@WebMvcTest(InternalNotifyCuratorController.class)
@Import(WebSliceTestConfiguration.class)
class InternalNotifyCuratorControllerTest {

    private static final JsonMapper JSON = JsonMapper.builder().build();
    private static final LocalDate TODAY = LocalDate.of(2026, 11, 20);
    private static final UUID STUDENT = UUID.fromString("5a1d0000-0000-4000-8000-000000000001");
    private static final UUID ALERT = UUID.fromString("a1e00000-0000-4000-8000-000000000001");

    @Autowired
    private MockMvc mockMvc;

    @MockitoBean
    private JwtDecoder jwtDecoder;

    @MockitoBean
    private CuratorDigestService digests;

    @TestBean
    private Clock clock;

    static Clock clock() {
        return Clock.fixed(Instant.parse("2026-11-20T14:30:00Z"), ZoneId.of("Europe/Kyiv"));
    }

    @Test
    void theDigestsMatchTheSharedFixture() throws Exception {
        StudentDto absent = new StudentDto(STUDENT, "Тестенко О.");
        given(digests.digests(TODAY, false)).willReturn(new CuratorDigestsDto(TODAY,
                Instant.parse("2026-11-20T14:30:00Z"), false, List.of(new GroupDigestDto(
                new GroupDto(UUID.fromString("6b000000-0000-4000-8000-000000000001"), "4КІ1"),
                new CuratorDto(UUID.fromString("7e000000-0000-4000-8000-000000000001"),
                        UUID.fromString("ac000000-0000-4000-8000-000000000331")),
                new DayAbsencesDto(1, 4, 2, List.of(new StudentDayDto(absent, 2, 4, 2))),
                new DayGradesDto(5, 1, List.of(new StudentGradesDto(new StudentDto(
                        UUID.fromString("5a1d0000-0000-4000-8000-000000000002"), "Прикладна М."), 1))),
                List.of(new AlertDto(ALERT, absent, "ABSENCES", AbsenceLevel.WARN, 20, "SEMESTER", 22,
                        Instant.parse("2026-11-20T09:40:00Z")))))));

        String body = mockMvc.perform(get("/api/internal/notify/curator/digests").param("date", "2026-11-20")
                        .with(TestJwts.service()))
                .andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString(StandardCharsets.UTF_8);

        assertThat(JSON.readTree(body)).isEqualTo(fixture("curator-digests.json"));
    }

    @Test
    void alertsOnlyIsPassedOn() throws Exception {
        given(digests.digests(TODAY, true)).willReturn(new CuratorDigestsDto(TODAY, clock().instant(), true,
                List.of()));

        mockMvc.perform(get("/api/internal/notify/curator/digests").param("date", "2026-11-20")
                        .param("alertsOnly", "true").with(TestJwts.service()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.alertsOnly").value(true))
                .andExpect(jsonPath("$.groups").isEmpty());
    }

    @Test
    void theDateIsRequiredAndBounded() throws Exception {
        for (String date : List.of("2026-11-21", "2026-11-12", "вчора")) {
            mockMvc.perform(get("/api/internal/notify/curator/digests").param("date", date)
                            .with(TestJwts.service()))
                    .andExpect(status().isBadRequest());
        }
        mockMvc.perform(get("/api/internal/notify/curator/digests").with(TestJwts.service()))
                .andExpect(status().isBadRequest());
        mockMvc.perform(get("/api/internal/notify/curator/digests").param("date", "2026-11-13")
                        .with(TestJwts.service()))
                .andExpect(status().isOk());
        then(digests).should().digests(LocalDate.of(2026, 11, 13), false);
    }

    @Test
    void ackReturnsTheSharedFixture() throws Exception {
        given(digests.ack(List.of(ALERT))).willReturn(1);

        String body = mockMvc.perform(post("/api/internal/notify/curator/alerts/ack")
                        .contentType(MediaType.APPLICATION_JSON).content("{\"ids\":[\"" + ALERT + "\"]}")
                        .with(TestJwts.service()))
                .andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString(StandardCharsets.UTF_8);

        assertThat(JSON.readTree(body)).isEqualTo(fixture("curator-alerts-ack.json"));
    }

    @Test
    void ackRefusesAnEmptyOrHugeList() throws Exception {
        StringBuilder many = new StringBuilder("{\"ids\":[");
        for (int i = 0; i < 501; i++) {
            many.append(i == 0 ? "" : ",").append('"').append(UUID.randomUUID()).append('"');
        }
        many.append("]}");
        for (String body : List.of("{\"ids\":[]}", "{}", "{\"ids\":[null]}", many.toString())) {
            mockMvc.perform(post("/api/internal/notify/curator/alerts/ack").contentType(MediaType.APPLICATION_JSON)
                            .content(body).with(TestJwts.service()))
                    .andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.errors[0].field").value("ids"));
        }
        then(digests).should(org.mockito.Mockito.never()).ack(any());
    }

    @Test
    void onlyTheNotificationServiceCallsThem() throws Exception {
        String path = "/api/internal/notify/curator/digests?date=2026-11-20";
        mockMvc.perform(get(path)).andExpect(status().isUnauthorized());
        mockMvc.perform(get(path).with(TestJwts.admin())).andExpect(status().isForbidden());
        mockMvc.perform(get(path).with(TestJwts.teacher())).andExpect(status().isForbidden());
        mockMvc.perform(get(path).with(TestJwts.importerService())).andExpect(status().isForbidden());
        mockMvc.perform(post("/api/internal/notify/curator/alerts/ack").contentType(MediaType.APPLICATION_JSON)
                        .content("{\"ids\":[\"" + ALERT + "\"]}").with(TestJwts.teacher()))
                .andExpect(status().isForbidden());
        then(digests).should(org.mockito.Mockito.never()).digests(any(), anyBoolean());
        then(digests).should(org.mockito.Mockito.never()).ack(any());
    }

    static JsonNode fixture(String name) throws Exception {
        String relative = "testdata/contracts/notify/" + name;
        Path dir = Path.of("").toAbsolutePath();
        while (dir != null && !Files.exists(dir.resolve(relative))) {
            dir = dir.getParent();
        }
        if (dir == null) {
            throw new IllegalStateException(relative + " not found above the working directory");
        }
        return JSON.readTree(Files.readString(dir.resolve(relative), StandardCharsets.UTF_8));
    }
}
