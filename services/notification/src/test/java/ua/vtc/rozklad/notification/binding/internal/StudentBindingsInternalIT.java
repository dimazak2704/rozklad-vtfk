package ua.vtc.rozklad.notification.binding.internal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.hasSize;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors;
import org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.JwtRequestPostProcessor;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import ua.vtc.rozklad.notification.binding.BindingTarget;
import ua.vtc.rozklad.notification.config.Roles;
import ua.vtc.rozklad.notification.config.TokenRoles;
import ua.vtc.rozklad.notification.support.IntegrationTest;

/**
 * {@code GET /api/internal/bindings/students} (lane 3-3b): core's token only; the students of the group and of the
 * roster core passes (a binding that still names an earlier group counts), ids only, the shape of the shared
 * fixture {@code testdata/contracts/internal/student-bindings.json}; 400 without a group or with too many ids.
 */
class StudentBindingsInternalIT extends IntegrationTest {

    private static final String URL = "/api/internal/bindings/students";
    private static final UUID GROUP = UUID.fromString("5f1c2a60-0000-4000-8000-000000000041");
    private static final UUID OTHER_GROUP = UUID.fromString("5f1c2a60-0000-4000-8000-000000000042");
    private static final JsonMapper JSON = JsonMapper.builder().build();

    @Test
    void listsTheGroupsStudentChatsAndTheRosterStudentsBoundUnderAnEarlierGroup() throws Exception {
        UUID first = UUID.randomUUID();
        UUID firstAccount = UUID.randomUUID();
        UUID moved = UUID.randomUUID();
        UUID stranger = UUID.randomUUID();
        bindings.bind(BindingTarget.student(first, firstAccount, "Ніна", GROUP, "4КІ1"), privateChat(9101));
        bindings.bind(BindingTarget.student(moved, UUID.randomUUID(), "Олег", OTHER_GROUP, "3КІ1"), privateChat(9102));
        bindings.bind(BindingTarget.student(stranger, UUID.randomUUID(), "Ігор", OTHER_GROUP, "3КІ1"),
                privateChat(9103));
        teacherChat(9104, UUID.randomUUID(), "Кренцін М.Д.");

        mockMvc.perform(get(URL).param("groupId", GROUP.toString()).with(core()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.groupId").value(GROUP.toString()))
                .andExpect(jsonPath("$.students", hasSize(1)))
                .andExpect(jsonPath("$.students[0].studentId").value(first.toString()))
                .andExpect(jsonPath("$.students[0].accountId").value(firstAccount.toString()))
                .andExpect(jsonPath("$.students[0].linkedAt").isNotEmpty())
                .andExpect(jsonPath("$.students[0].chatId").doesNotExist());

        MvcResult withRoster = mockMvc.perform(get(URL).param("groupId", GROUP.toString())
                        .param("studentId", first.toString(), moved.toString()).with(core()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.students", hasSize(2)))
                .andReturn();
        String body = withRoster.getResponse().getContentAsString(StandardCharsets.UTF_8);
        assertThat(body).contains(moved.toString()).doesNotContain(stranger.toString());
        assertSameShape(JSON.readTree(body), fixture());
    }

    @Test
    void onlyCoresTokenMayAsk() throws Exception {
        MockHttpServletRequestBuilder request = get(URL).param("groupId", GROUP.toString());
        mockMvc.perform(request).andExpect(status().isUnauthorized());
        mockMvc.perform(get(URL).param("groupId", GROUP.toString()).with(jwt("admin", Roles.ADMIN)))
                .andExpect(status().isForbidden());
        mockMvc.perform(get(URL).param("groupId", GROUP.toString()).with(jwt("student1", Roles.STUDENT)))
                .andExpect(status().isForbidden());
        mockMvc.perform(get(URL).param("groupId", GROUP.toString())
                        .with(jwt("service-account-rozklad-scheduler", Roles.SERVICE)))
                .andExpect(status().isForbidden());
    }

    @Test
    void aMissingGroupOrTooManyStudentsIs400() throws Exception {
        mockMvc.perform(get(URL).with(core())).andExpect(status().isBadRequest());
        mockMvc.perform(get(URL).param("groupId", "not-a-uuid").with(core())).andExpect(status().isBadRequest());
        String[] many = new String[StudentBindingsInternalController.MAX_STUDENTS + 1];
        for (int i = 0; i < many.length; i++) {
            many[i] = UUID.randomUUID().toString();
        }
        mockMvc.perform(get(URL).param("groupId", GROUP.toString()).param("studentId", many).with(core()))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("studentId"));
    }

    @Test
    void anEmptyGroupAnswersAnEmptyList() throws Exception {
        mockMvc.perform(get(URL).param("groupId", GROUP.toString()).param("studentId", UUID.randomUUID().toString())
                        .with(core()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.students", hasSize(0)));
    }

    /** Every field of the fixture is in the answer with the same JSON type (and nothing core does not expect). */
    private static void assertSameShape(JsonNode actual, JsonNode expected) {
        assertThat(fieldNames(actual)).containsExactlyInAnyOrderElementsOf(fieldNames(expected));
        JsonNode actualStudent = actual.get("students").get(0);
        JsonNode expectedStudent = expected.get("students").get(0);
        assertThat(fieldNames(actualStudent)).containsExactlyInAnyOrderElementsOf(fieldNames(expectedStudent));
        for (String name : fieldNames(expectedStudent)) {
            assertThat(actualStudent.get(name).getNodeType()).as(name)
                    .isEqualTo(expectedStudent.get(name).getNodeType());
        }
    }

    private static List<String> fieldNames(JsonNode node) {
        return List.copyOf(node.propertyNames());
    }

    private static JsonNode fixture() throws Exception {
        String relative = "testdata/contracts/internal/student-bindings.json";
        Path dir = Path.of("").toAbsolutePath();
        while (dir != null && !Files.exists(dir.resolve(relative))) {
            dir = dir.getParent();
        }
        if (dir == null) {
            throw new IllegalStateException(relative + " not found above the working directory");
        }
        return JSON.readTree(Files.readString(dir.resolve(relative), StandardCharsets.UTF_8));
    }

    private static JwtRequestPostProcessor core() {
        return jwt("service-account-rozklad-core", Roles.SERVICE, Roles.SERVICE_CORE);
    }

    private static JwtRequestPostProcessor jwt(String username, String... roles) {
        return SecurityMockMvcRequestPostProcessors.jwt()
                .jwt(jwt -> jwt.subject(UUID.randomUUID().toString())
                        .claim("preferred_username", username)
                        .claim("roles", List.of(roles)))
                .authorities(TokenRoles::authorities);
    }
}
