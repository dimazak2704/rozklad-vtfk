package ua.vtc.rozklad.core.contingent.web;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.BDDMockito.given;
import static org.mockito.BDDMockito.then;
import static org.mockito.Mockito.never;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.net.URI;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest;
import org.springframework.context.annotation.Import;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ProblemDetail;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.web.ErrorResponseException;
import ua.vtc.rozklad.core.contingent.StudentStatus;
import ua.vtc.rozklad.core.contingent.internal.StudentAccountLinkService;
import ua.vtc.rozklad.core.contingent.internal.StudentDtos.AccountLinkRequest;
import ua.vtc.rozklad.core.contingent.internal.StudentDtos.StudentDetailDto;
import ua.vtc.rozklad.core.contingent.internal.StudentDtos.StudentDto;
import ua.vtc.rozklad.core.support.TestJwts;
import ua.vtc.rozklad.core.support.WebSliceTestConfiguration;

/** HTTP contract of {@code PUT /api/admin/students/{id}/account}: validation, the 409 code, security. */
@WebMvcTest(AdminStudentAccountController.class)
@Import(WebSliceTestConfiguration.class)
class AdminStudentAccountControllerTest {

    private static final UUID STUDENT = UUID.randomUUID();
    private static final UUID ACCOUNT = UUID.randomUUID();

    @Autowired
    private MockMvc mockMvc;

    @MockitoBean
    private JwtDecoder jwtDecoder;

    @MockitoBean
    private StudentAccountLinkService links;

    @Test
    void theAdminLinksAnAccountAndSeesIt() throws Exception {
        given(links.link(eq(STUDENT), eq(new AccountLinkRequest(ACCOUNT, 3L)), eq("admin"))).willReturn(detail());

        link("{\"accountId\":\"%s\",\"version\":3}".formatted(ACCOUNT))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.student.accountId").value(ACCOUNT.toString()))
                .andExpect(jsonPath("$.student.version").value(4));
    }

    @Test
    void accountAndVersionAreRequired() throws Exception {
        link("{}")
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("accountId"))
                .andExpect(jsonPath("$.errors[0].message").value("Вкажіть обліковий запис."))
                .andExpect(jsonPath("$.errors[1].field").value("version"));
        then(links).should(never()).link(any(), any(), any());
    }

    @Test
    void aConflictKeepsItsStableCode() throws Exception {
        ProblemDetail body = ProblemDetail.forStatusAndDetail(HttpStatus.CONFLICT, "Обліковий запис працівника.");
        body.setType(URI.create("urn:rozklad:problem:conflict"));
        body.setProperty("code", "ACCOUNT_IS_STAFF");
        given(links.link(any(), any(), any())).willThrow(new ErrorResponseException(HttpStatus.CONFLICT, body, null));

        link("{\"accountId\":\"%s\",\"version\":0}".formatted(ACCOUNT))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("ACCOUNT_IS_STAFF"));
    }

    @Test
    void onlyTheAdminLinks() throws Exception {
        String json = "{\"accountId\":\"%s\",\"version\":0}".formatted(ACCOUNT);
        mockMvc.perform(put("/api/admin/students/{id}/account", STUDENT).contentType(MediaType.APPLICATION_JSON)
                .content(json)).andExpect(status().isUnauthorized());
        mockMvc.perform(put("/api/admin/students/{id}/account", STUDENT).with(TestJwts.user(ACCOUNT, "student1",
                "STUDENT")).contentType(MediaType.APPLICATION_JSON).content(json)).andExpect(status().isForbidden());
        mockMvc.perform(put("/api/admin/students/{id}/account", STUDENT).with(TestJwts.teacher())
                .contentType(MediaType.APPLICATION_JSON).content(json)).andExpect(status().isForbidden());
        then(links).should(never()).link(any(), any(), any());
    }

    private org.springframework.test.web.servlet.ResultActions link(String json) throws Exception {
        return mockMvc.perform(put("/api/admin/students/{id}/account", STUDENT).with(TestJwts.admin())
                .contentType(MediaType.APPLICATION_JSON).content(json));
    }

    private static StudentDetailDto detail() {
        return new StudentDetailDto(new StudentDto(STUDENT, "Зразкова", "Ніна", null, "Зразкова Ніна", "Зразкова Н.",
                null, null, false, null, StudentStatus.STUDYING, null, null, ACCOUNT, 4), List.of(), List.of(),
                List.of());
    }
}
