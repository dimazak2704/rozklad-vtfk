package ua.vtc.rozklad.core.journal.web;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.BDDMockito.given;
import static org.mockito.BDDMockito.then;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest;
import org.springframework.context.annotation.Import;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import ua.vtc.rozklad.core.journal.internal.notify.PendingDtos.DisciplineDto;
import ua.vtc.rozklad.core.journal.internal.notify.PendingDtos.GroupDto;
import ua.vtc.rozklad.core.journal.internal.notify.PendingDtos.PendingPairDto;
import ua.vtc.rozklad.core.journal.internal.notify.PendingDtos.PendingPairsDto;
import ua.vtc.rozklad.core.journal.internal.notify.PendingDtos.TeacherDto;
import ua.vtc.rozklad.core.journal.internal.notify.PendingPairsService;
import ua.vtc.rozklad.core.shared.error.FieldValidationException;
import ua.vtc.rozklad.core.support.TestJwts;
import ua.vtc.rozklad.core.support.WebSliceTestConfiguration;

/** The pending-pairs internal (lane 3-3a): the answer is the shared fixture; {@code since} is required; service only. */
@WebMvcTest(InternalJournalPendingController.class)
@Import(WebSliceTestConfiguration.class)
class InternalJournalPendingControllerTest {

    private static final JsonMapper JSON = JsonMapper.builder().build();
    private static final Instant SINCE = Instant.parse("2026-11-20T06:00:00Z");

    @Autowired
    private MockMvc mockMvc;

    @MockitoBean
    private JwtDecoder jwtDecoder;

    @MockitoBean
    private PendingPairsService pending;

    @Test
    void theAnswerMatchesTheSharedFixture() throws Exception {
        given(pending.pending(SINCE)).willReturn(new PendingPairsDto(SINCE, Instant.parse("2026-11-20T09:15:00Z"),
                List.of(new PendingPairDto(UUID.fromString("c0000000-0000-4000-8000-000000000331"),
                        UUID.fromString("9b000000-0000-4000-8000-000000000001"), LocalDate.of(2026, 11, 20), 1,
                        Instant.parse("2026-11-20T06:30:00Z"), Instant.parse("2026-11-20T07:50:00Z"), 0, false,
                        new GroupDto(UUID.fromString("6b000000-0000-4000-8000-000000000001"), "4КІ1"),
                        new DisciplineDto(UUID.fromString("d1000000-0000-4000-8000-000000000001"), "СТП",
                                "Сучасні технології проєктування"),
                        new TeacherDto(UUID.fromString("7e000000-0000-4000-8000-000000000001"),
                                UUID.fromString("ac000000-0000-4000-8000-000000000331"))))));

        String body = mockMvc.perform(get("/api/internal/notify/journal/pending")
                        .param("since", "2026-11-20T06:00:00Z").with(TestJwts.service()))
                .andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString(StandardCharsets.UTF_8);

        assertThat(JSON.readTree(body)).isEqualTo(fixture("journal-pending.json"));
    }

    @Test
    void sinceIsRequiredAndValidated() throws Exception {
        mockMvc.perform(get("/api/internal/notify/journal/pending").with(TestJwts.service()))
                .andExpect(status().isBadRequest());
        mockMvc.perform(get("/api/internal/notify/journal/pending").param("since", "вчора")
                        .with(TestJwts.service()))
                .andExpect(status().isBadRequest());
        given(pending.pending(Instant.parse("2026-10-01T00:00:00Z")))
                .willThrow(FieldValidationException.of("since", "Не раніше ніж за 8 днів до цього моменту"));
        mockMvc.perform(get("/api/internal/notify/journal/pending").param("since", "2026-10-01T00:00:00Z")
                        .with(TestJwts.service()))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("since"));
    }

    @Test
    void onlyTheNotificationServiceReadsIt() throws Exception {
        String path = "/api/internal/notify/journal/pending?since=2026-11-20T06:00:00Z";
        mockMvc.perform(get(path)).andExpect(status().isUnauthorized());
        mockMvc.perform(get(path).with(TestJwts.admin())).andExpect(status().isForbidden());
        mockMvc.perform(get(path).with(TestJwts.teacher())).andExpect(status().isForbidden());
        mockMvc.perform(get(path).with(TestJwts.importerService())).andExpect(status().isForbidden());
        then(pending).should(org.mockito.Mockito.never()).pending(any());
    }

    private static JsonNode fixture(String name) throws Exception {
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
