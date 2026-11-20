package ua.vtc.rozklad.core.shared.security;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest;
import org.springframework.context.annotation.Import;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.test.web.servlet.request.RequestPostProcessor;
import org.springframework.web.bind.annotation.RestController;
import ua.vtc.rozklad.core.support.TestJwts;
import ua.vtc.rozklad.core.support.WebSliceTestConfiguration;

/**
 * The rows of the core matcher table (diploma ROADMAP §5.3) that have no endpoint yet, so {@code SecurityMatrixIT}
 * cannot reach them: later lanes add controllers under these paths and must find the rule already in place. No
 * controller is loaded; {@code pass} means the security chain let the request through (here it ends in 404).
 */
@WebMvcTest(controllers = SecurityConfigTest.NoEndpoints.class)
@Import(WebSliceTestConfiguration.class)
class SecurityConfigTest {

    @Autowired
    private MockMvc mvc;

    @MockitoBean
    private JwtDecoder jwtDecoder;

    @ParameterizedTest(name = "GET {0}: guest {1}, STUDENT {2}, TEACHER {3}, ADMIN {4}, NOTIFICATION {5}, IMPORTER {6}")
    @CsvSource({
            // #5 і #6: /api/me — і студенту, а все під /api/me/** — лише персоналу
            "/api/me,                                    401, pass, pass, pass, 403, 403",
            "/api/me/profile,                            401, 403,  pass, pass, 403, 403",
            "/api/me/curator/groups,                     401, 403,  pass, pass, 403, 403",
            // #7 кабінет студента
            "/api/student/me/grades,                     401, pass, 403,  403,  403, 403",
            "/api/student,                               401, pass, 403,  403,  403, 403",
            // #8, #9, #10
            "/api/capabilities,                          401, pass, pass, pass, 403, 403",
            "/api/capabilities/extra,                    401, 403,  403,  403,  403, 403",
            "/api/assist/nl-query,                       401, 403,  pass, pass, 403, 403",
            "/api/events/stream,                         401, pass, pass, pass, 403, 403",
            // #11–#14: внутрішнє API за ролями сервісів
            "/api/internal/notify/students/by-account/x, 401, 403,  403,  403,  pass, 403",
            "/api/internal/notify,                       401, 403,  403,  403,  pass, 403",
            "/api/internal/catalog/snapshot,             401, 403,  403,  403,  403, pass",
            "/api/internal/reports/x,                    401, 403,  403,  403,  403, 403",
            "/api/internal/notifyx,                      401, 403,  403,  403,  403, 403",
            // #3, #4
            "/api/admin/import/anything,                 401, 403,  403,  pass, 403, pass",
            "/api/admin/students/import/preview,         401, 403,  403,  pass, 403, 403",
            // #1, #2, #15, #16
            "/actuator/health/readiness,                 pass, pass, pass, pass, pass, pass",
            "/actuator/metrics,                          401, 403,  403,  pass, 403, 403",
            "/api/public/schedule/group/x,               pass, pass, pass, pass, pass, pass",
            "/api/unknown,                               401, 403,  403,  403,  403, 403",
            "/,                                          401, 403,  403,  403,  403, 403"
    })
    void theTableAnswersEveryRole(String path, String guest, String student, String teacher, String admin,
                                  String notification, String importer) throws Exception {
        String[] expected = {guest, student, teacher, admin, notification, importer};
        for (int i = 0; i < SecurityMatrixIT.ROLES.size(); i++) {
            String role = SecurityMatrixIT.ROLES.get(i);
            assertThat(outcome(get(path), SecurityMatrixIT.token(role))).as("GET %s as %s", path, role)
                    .isEqualTo(expected[i]);
        }
    }

    /** Core's own token opens nothing in core: it is for calling notification and the importer. */
    @ParameterizedTest
    @CsvSource({"/api/me", "/api/me/journal/gradebooks", "/api/student/me", "/api/capabilities",
            "/api/internal/notify/x", "/api/internal/catalog/snapshot", "/api/admin/import/x", "/api/events/stream"})
    void coresOwnTokenIsUselessAgainstCore(String path) throws Exception {
        RequestPostProcessor core = TestJwts.user(UUID.randomUUID(), "service-account-rozklad-core", Roles.SERVICE,
                Roles.SERVICE_CORE);

        assertThat(outcome(get(path), core)).isEqualTo("403");
        assertThat(outcome(post(path), core)).isEqualTo("403");
    }

    @Test
    void aStudentCannotWriteThroughTheProfileRuleIntoStaffPaths() throws Exception {
        RequestPostProcessor student = SecurityMatrixIT.token("STUDENT");

        assertThat(outcome(post("/api/me/journal/gradebooks/x/entries/batch"), student)).isEqualTo("403");
        assertThat(outcome(post("/api/me/"), student)).isEqualTo("403");
        assertThat(outcome(post("/api/admin/students"), student)).isEqualTo("403");
    }

    private String outcome(MockHttpServletRequestBuilder request, RequestPostProcessor token) throws Exception {
        if (token != null) {
            request.with(token);
        }
        int status = mvc.perform(request).andReturn().getResponse().getStatus();
        return status == 401 || status == 403 ? String.valueOf(status) : "pass";
    }

    /**
     * Narrows the slice so that no real controller is loaded (a nested class of a test is not scanned itself, so
     * the slice ends with no handler at all and every request that passes security answers 404).
     */
    @RestController
    static class NoEndpoints {
    }
}
