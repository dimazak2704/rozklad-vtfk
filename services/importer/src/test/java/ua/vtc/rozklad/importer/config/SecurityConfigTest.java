package ua.vtc.rozklad.importer.config;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.request;

import java.util.List;
import java.util.UUID;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest;
import org.springframework.context.annotation.Import;
import org.springframework.http.HttpMethod;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors;
import org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.JwtRequestPostProcessor;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * The URL rules of the importer (diploma ROADMAP §5.3) for every role, on probe endpoints: the AI assist API is
 * for core's own token only (it carries payloads masked by core); the bot keeps parsing absences; the rest of the
 * import API stays the admin's.
 */
@WebMvcTest(controllers = SecurityConfigTest.Probes.class)
@Import({SecurityConfig.class, ProblemDetailSecurityHandlers.class, SecurityConfigTest.Probes.class})
class SecurityConfigTest {

    private static final List<String> ROLES = List.of("guest", "STUDENT", "TEACHER", "ADMIN", "SERVICE_CORE",
            "SERVICE_NOTIFICATION");

    @Autowired
    private MockMvc mvc;

    @MockitoBean
    private JwtDecoder jwtDecoder;

    @ParameterizedTest(name = "{0} {1}: guest {2}, STUDENT {3}, TEACHER {4}, ADMIN {5}, CORE {6}, BOT {7}")
    @CsvSource({
            "POST, /api/import/ai/assist/STUDENT_LIST_LAYOUT,   401, 403,  403,  403,  pass, 403",
            "POST, /api/import/ai/assist,                       401, 403,  403,  403,  pass, 403",
            "GET,  /api/import/ai/assist/x/usage,               401, 403,  403,  403,  pass, 403",
            "POST, /api/import/ai/parse-absence,                401, 403,  403,  pass, pass, pass",
            "GET,  /api/import/ai/parse-absence,                401, 403,  403,  pass, 403,  403",
            "POST, /api/import/ai/assistant,                    401, 403,  403,  pass, 403,  403",
            "POST, /api/import/jobs,                            401, 403,  403,  pass, 403,  403",
            "GET,  /api/other,                                  401, 403,  403,  403,  403,  403"
    })
    void eachRoleGetsWhatTheTableSays(String method, String path, String guest, String student, String teacher,
                                      String admin, String core, String bot) throws Exception {
        String[] expected = {guest, student, teacher, admin, core, bot};
        for (int i = 0; i < ROLES.size(); i++) {
            MockHttpServletRequestBuilder call = request(HttpMethod.valueOf(method), path);
            JwtRequestPostProcessor token = token(ROLES.get(i));
            if (token != null) {
                call.with(token);
            }
            MockHttpServletResponse response = mvc.perform(call).andReturn().getResponse();
            String outcome = response.getStatus() == 401 || response.getStatus() == 403
                    ? String.valueOf(response.getStatus()) : "pass";
            assertThat(outcome).as("%s %s as %s", method, path, ROLES.get(i)).isEqualTo(expected[i]);
            if ("pass".equals(outcome)) {
                assertThat(response.getContentAsString()).isEqualTo("reached");
            }
        }
    }

    private static JwtRequestPostProcessor token(String role) {
        return switch (role) {
            case "guest" -> null;
            case "SERVICE_CORE" -> jwt("service-account-rozklad-core", Roles.SERVICE, Roles.SERVICE_CORE);
            case "SERVICE_NOTIFICATION" -> jwt("service-account-rozklad-notification", Roles.SERVICE,
                    "SERVICE_NOTIFICATION");
            default -> jwt(role.toLowerCase(), role);
        };
    }

    private static JwtRequestPostProcessor jwt(String username, String... roles) {
        return SecurityMockMvcRequestPostProcessors.jwt()
                .jwt(jwt -> jwt.subject(UUID.randomUUID().toString())
                        .claim("preferred_username", username)
                        .claim("roles", List.of(roles)))
                .authorities(TokenRoles::authorities);
    }

    /**
     * Stand-ins for the controllers behind the rules; every path answers 200 «reached». Imported, because a
     * nested class of a test is not component-scanned.
     */
    @RestController
    static class Probes {

        @RequestMapping({"/api/import/**", "/api/other"})
        String reached() {
            return "reached";
        }
    }
}
