package ua.vtc.rozklad.core.contingent.web;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.BDDMockito.given;
import static org.mockito.BDDMockito.then;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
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
import ua.vtc.rozklad.core.contingent.internal.account.NotifyStudentService;
import ua.vtc.rozklad.core.contingent.internal.account.StudentAccountDtos.NotifyStudentDto;
import ua.vtc.rozklad.core.shared.error.NotFoundException;
import ua.vtc.rozklad.core.support.TestJwts;
import ua.vtc.rozklad.core.support.WebSliceTestConfiguration;

/**
 * Contract of {@code GET /api/internal/notify/students/by-account/{accountId}}: the answer is exactly the shared
 * fixture {@code testdata/contracts/notify/student-by-account.json} that notification (lane 1-4a) codes against; 404
 * for an unlinked account; only the notification service may call it.
 */
@WebMvcTest(InternalNotifyStudentController.class)
@Import(WebSliceTestConfiguration.class)
class InternalNotifyStudentControllerTest {

    private static final String FIXTURE = "testdata/contracts/notify/student-by-account.json";
    private static final JsonMapper JSON = JsonMapper.builder().build();

    @Autowired
    private MockMvc mockMvc;

    @MockitoBean
    private JwtDecoder jwtDecoder;

    @MockitoBean
    private NotifyStudentService students;

    @Test
    void theAnswerMatchesTheSharedFixture() throws Exception {
        JsonNode fixture = fixture();
        UUID account = UUID.fromString(fixture.path("accountId").asString());
        given(students.byAccount(account)).willReturn(new NotifyStudentDto(
                UUID.fromString(fixture.path("studentId").asString()), account,
                fixture.path("firstName").asString(), UUID.fromString(fixture.path("groupId").asString()),
                fixture.path("groupCode").asString(), fixture.path("enrolled").asBoolean(),
                fixture.path("accountActive").asBoolean()));

        String body = mockMvc.perform(get("/api/internal/notify/students/by-account/{id}", account)
                        .with(TestJwts.service()))
                .andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString(StandardCharsets.UTF_8);

        // рівність дерев: жодного зайвого чи відсутнього поля проти фікстури споживача
        assertThat(JSON.readTree(body)).isEqualTo(fixture);
    }

    @Test
    void aStudentWithoutAGroupKeepsTheNullFields() throws Exception {
        UUID account = UUID.randomUUID();
        given(students.byAccount(account)).willReturn(new NotifyStudentDto(UUID.randomUUID(), account, "Ніна", null,
                null, false, false));

        mockMvc.perform(get("/api/internal/notify/students/by-account/{id}", account).with(TestJwts.service()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.groupId").isEmpty())
                .andExpect(jsonPath("$.groupCode").isEmpty())
                .andExpect(jsonPath("$.enrolled").value(false))
                .andExpect(jsonPath("$.accountActive").value(false));
    }

    @Test
    void anUnlinkedAccountIs404() throws Exception {
        UUID account = UUID.randomUUID();
        given(students.byAccount(account)).willThrow(new NotFoundException("не знайдено"));

        mockMvc.perform(get("/api/internal/notify/students/by-account/{id}", account).with(TestJwts.service()))
                .andExpect(status().isNotFound());
    }

    @Test
    void onlyTheNotificationServiceReadsIt() throws Exception {
        UUID account = UUID.randomUUID();
        String path = "/api/internal/notify/students/by-account/{id}";

        mockMvc.perform(get(path, account)).andExpect(status().isUnauthorized());
        mockMvc.perform(get(path, account).with(TestJwts.admin())).andExpect(status().isForbidden());
        mockMvc.perform(get(path, account).with(TestJwts.importerService())).andExpect(status().isForbidden());
        mockMvc.perform(get(path, account).with(TestJwts.user(account, "student1", "STUDENT")))
                .andExpect(status().isForbidden());
        then(students).shouldHaveNoInteractions();
    }

    private static JsonNode fixture() throws Exception {
        Path dir = Path.of("").toAbsolutePath();
        while (dir != null && !Files.exists(dir.resolve(FIXTURE))) {
            dir = dir.getParent();
        }
        if (dir == null) {
            throw new IllegalStateException(FIXTURE + " not found above the working directory");
        }
        return JSON.readTree(Files.readString(dir.resolve(FIXTURE), StandardCharsets.UTF_8));
    }
}
