package ua.vtc.rozklad.core.shared.security;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.request;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.util.List;
import java.util.UUID;
import java.util.stream.Stream;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.MethodSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest;
import org.springframework.context.annotation.Import;
import org.springframework.http.HttpMethod;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import ua.vtc.rozklad.core.support.TestJwts;
import ua.vtc.rozklad.core.support.WebSliceTestConfiguration;

/**
 * The URL rules of {@link SecurityConfig} for the role DISPATCHER, against a controller that answers 204 to
 * anything: the office is his, the system area ({@link SecurityConfig#SYSTEM_PATHS}) is read-only, the service and
 * actuator endpoints are closed. Only the security chain decides here, no business code.
 */
@WebMvcTest(controllers = DispatcherAccessTest.AnythingController.class)
@Import({WebSliceTestConfiguration.class, DispatcherAccessTest.AnythingController.class})
class DispatcherAccessTest {

    private static final UUID ID = UUID.fromString("00000000-0000-4000-8000-000000000042");

    /** One concrete path per {@link SecurityConfig#SYSTEM_PATHS} entry and the actions the access page calls. */
    private static final List<String> SYSTEM = List.of(
            "/api/admin/settings",
            "/api/admin/settings/telegram",
            "/api/admin/access",
            "/api/admin/access/" + ID,
            "/api/admin/access/" + ID + "/revoke",
            "/api/admin/access/" + ID + "/restore",
            "/api/admin/access/" + ID + "/password-link",
            "/api/admin/access/" + ID + "/google",
            "/api/admin/invites",
            "/api/admin/invites/" + ID,
            "/api/admin/teachers/" + ID + "/account",
            "/api/admin/teachers/" + ID + "/account/history");

    private static final List<HttpMethod> CHANGES = List.of(HttpMethod.POST, HttpMethod.PUT, HttpMethod.PATCH,
            HttpMethod.DELETE);

    @Autowired
    private MockMvc mockMvc;

    @MockitoBean
    private JwtDecoder jwtDecoder;

    static Stream<String> systemPaths() {
        return SYSTEM.stream();
    }

    static Stream<Arguments> systemChanges() {
        return SYSTEM.stream().flatMap(path -> CHANGES.stream().map(method -> Arguments.of(method, path)));
    }

    @ParameterizedTest
    @MethodSource("systemPaths")
    void dispatcherReadsTheSystemArea(String path) throws Exception {
        mockMvc.perform(request(HttpMethod.GET, path).with(TestJwts.dispatcher()))
                .andExpect(status().isNoContent());
    }

    /** What keeps a dispatcher from granting access, changing roles or removing the owner. */
    @ParameterizedTest
    @MethodSource("systemChanges")
    void dispatcherChangesNothingInTheSystemArea(HttpMethod method, String path) throws Exception {
        mockMvc.perform(request(method, path).with(TestJwts.dispatcher()))
                .andExpect(status().isForbidden())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON))
                .andExpect(jsonPath("$.type").value("urn:rozklad:problem:forbidden"));
    }

    @ParameterizedTest
    @MethodSource("systemChanges")
    void adminChangesTheSystemArea(HttpMethod method, String path) throws Exception {
        mockMvc.perform(request(method, path).with(TestJwts.admin()))
                .andExpect(status().isNoContent());
    }

    /** Daily and planning work: catalog, changes, orders, generation, import, calendar. */
    @Test
    void dispatcherChangesTheOffice() throws Exception {
        List<Arguments> office = List.of(
                Arguments.of(HttpMethod.GET, "/api/admin/dashboard"),
                Arguments.of(HttpMethod.PUT, "/api/admin/teachers/" + ID),
                Arguments.of(HttpMethod.DELETE, "/api/admin/teachers/" + ID + "/aliases/" + UUID.randomUUID()),
                Arguments.of(HttpMethod.PUT, "/api/admin/teachers/" + ID + "/disciplines"),
                Arguments.of(HttpMethod.POST, "/api/admin/changes"),
                Arguments.of(HttpMethod.POST, "/api/admin/absences"),
                Arguments.of(HttpMethod.POST, "/api/admin/orders/" + ID + "/publish"),
                Arguments.of(HttpMethod.PUT, "/api/admin/orders/numbering"),
                Arguments.of(HttpMethod.POST, "/api/admin/timetable/versions/" + ID + "/publish"),
                Arguments.of(HttpMethod.POST, "/api/admin/generation/jobs"),
                Arguments.of(HttpMethod.POST, "/api/admin/import/timetable"),
                Arguments.of(HttpMethod.PUT, "/api/admin/shift-windows"),
                Arguments.of(HttpMethod.DELETE, "/api/admin/period-kinds/" + ID),
                Arguments.of(HttpMethod.PUT, "/api/admin/bell-profiles/" + ID));
        for (Arguments call : office) {
            HttpMethod method = (HttpMethod) call.get()[0];
            String path = (String) call.get()[1];
            mockMvc.perform(request(method, path).with(TestJwts.dispatcher()))
                    .andExpect(status().isNoContent());
        }
    }

    @ParameterizedTest
    @ValueSource(strings = {"/api/me", "/api/me/changes", "/api/events/stream"})
    void dispatcherHasACabinetAndTheLiveStream(String path) throws Exception {
        mockMvc.perform(request(HttpMethod.GET, path).with(TestJwts.dispatcher()))
                .andExpect(status().isNoContent());
    }

    /** One account may be a teacher and a dispatcher: both areas open, the system area stays read-only. */
    @Test
    void teachingDispatcherHasBothAreasButNoSystemChanges() throws Exception {
        var both = TestJwts.user(TestJwts.KRENTSIN_ID, "krentsin", Roles.TEACHER, Roles.DISPATCHER);
        mockMvc.perform(request(HttpMethod.GET, "/api/me").with(both)).andExpect(status().isNoContent());
        mockMvc.perform(request(HttpMethod.POST, "/api/admin/changes").with(both)).andExpect(status().isNoContent());
        mockMvc.perform(request(HttpMethod.PATCH, "/api/admin/access/" + ID).with(both))
                .andExpect(status().isForbidden());
    }

    @ParameterizedTest
    @ValueSource(strings = {"/actuator/metrics", "/api/internal/catalog/snapshot", "/api/internal/mail-recipients",
            "/api/internal/teachers/" + "00000000-0000-4000-8000-000000000042"})
    void dispatcherHasNoServiceEndpoints(String path) throws Exception {
        mockMvc.perform(request(HttpMethod.GET, path).with(TestJwts.dispatcher()))
                .andExpect(status().isForbidden());
    }

    @Test
    void actuatorStaysTheAdmins() throws Exception {
        mockMvc.perform(request(HttpMethod.GET, "/actuator/metrics").with(TestJwts.admin()))
                .andExpect(status().isNoContent());
    }

    @Test
    void teacherHasNoOfficeAndNoSystemArea() throws Exception {
        mockMvc.perform(request(HttpMethod.GET, "/api/admin/changes").with(TestJwts.teacher()))
                .andExpect(status().isForbidden());
        mockMvc.perform(request(HttpMethod.GET, "/api/admin/settings").with(TestJwts.teacher()))
                .andExpect(status().isForbidden());
    }

    @Test
    void anonymousGetsNothing() throws Exception {
        mockMvc.perform(request(HttpMethod.GET, "/api/admin/settings")).andExpect(status().isUnauthorized());
        mockMvc.perform(request(HttpMethod.GET, "/api/admin/changes")).andExpect(status().isUnauthorized());
    }

    /** The importer applies with its own token; it does not reach the rest of the office or the system area. */
    @Test
    void importerServiceKeepsOnlyTheImportApi() throws Exception {
        mockMvc.perform(request(HttpMethod.POST, "/api/admin/import/catalog").with(TestJwts.importerService()))
                .andExpect(status().isNoContent());
        mockMvc.perform(request(HttpMethod.GET, "/api/admin/settings").with(TestJwts.importerService()))
                .andExpect(status().isForbidden());
        mockMvc.perform(request(HttpMethod.GET, "/api/admin/changes").with(TestJwts.importerService()))
                .andExpect(status().isForbidden());
    }

    /** Answers 204 to any method on any path the tests call, so the status shows only what security decided. */
    @RestController
    static class AnythingController {

        @RequestMapping({"/api/**", "/actuator/**"})
        ResponseEntity<Void> anything() {
            return ResponseEntity.noContent().build();
        }
    }
}
