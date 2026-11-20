package ua.vtc.rozklad.notification.config;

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
 * The URL rules of notification (diploma ROADMAP §5.3) for every role, on probe endpoints that stand in for the
 * real and the planned controllers: students reach only their own binding, preferences and inbox; the internal
 * API is for core's own token (SERVICE_CORE) and nobody else.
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
            // ядро конвертує документи й рахує прив'язки власним токеном SERVICE_CORE
            "POST,   /api/internal/documents/convert,       401, 403,  403,  403,  pass, 403",
            "GET,    /api/internal/documents/x/preview,     401, 403,  403,  403,  pass, 403",
            "GET,    /api/internal/bindings/students,       401, 403,  403,  403,  pass, 403",
            // студент: власна прив'язка, налаштування, вхідні
            "GET,    /api/notify/bindings/me,               401, pass, pass, pass, 403,  403",
            "DELETE, /api/notify/bindings/me,               401, pass, pass, pass, 403,  403",
            "POST,   /api/notify/bindings/me/code,          401, pass, pass, pass, 403,  403",
            "GET,    /api/notify/preferences/me,            401, pass, pass, pass, 403,  403",
            "PUT,    /api/notify/preferences/me,            401, pass, pass, pass, 403,  403",
            "GET,    /api/notify/inbox,                     401, pass, pass, pass, 403,  403",
            "GET,    /api/notify/inbox/unread-count,        401, pass, pass, pass, 403,  403",
            "POST,   /api/notify/inbox/x/read,              401, pass, pass, pass, 403,  403",
            // далі — як і раніше: e-mail і коди лише персоналу, решта — адміністратору
            "GET,    /api/notify/email/me,                  401, 403,  pass, pass, 403,  403",
            "POST,   /api/notify/bindings/codes,            401, 403,  pass, pass, 403,  403",
            "GET,    /api/notify/bindings,                  401, 403,  403,  pass, 403,  403",
            "GET,    /api/notify/preferences,               401, 403,  403,  pass, 403,  403",
            "GET,    /api/notify/deliveries,                401, 403,  403,  pass, 403,  403",
            "POST,   /api/notify/telegram/webhook,          pass, pass, pass, pass, pass, pass",
            "GET,    /api/documents/orders/x.pdf,           pass, pass, pass, pass, pass, pass",
            "POST,   /api/documents/orders/render,          401, 403,  403,  pass, 403,  403",
            "GET,    /api/other,                            401, 403,  403,  403,  403,  403"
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
            if ("pass".equals(expected[i]) && path.startsWith("/api/internal/")) {
                // токен ядра справді доходить до обробника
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

        @RequestMapping({"/api/internal/**", "/api/notify/**", "/api/documents/**", "/api/other"})
        String reached() {
            return "reached";
        }
    }
}
