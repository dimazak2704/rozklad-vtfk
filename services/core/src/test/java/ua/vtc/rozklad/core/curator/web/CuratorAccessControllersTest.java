package ua.vtc.rozklad.core.curator.web;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.BDDMockito.given;
import static org.mockito.BDDMockito.then;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
import org.hamcrest.Matchers;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest;
import org.springframework.context.annotation.Import;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.web.ErrorResponseException;
import ua.vtc.rozklad.core.contingent.StudentClaims.IssuedClaim;
import ua.vtc.rozklad.core.curator.internal.access.StudentAccessDtos.AccessStage;
import ua.vtc.rozklad.core.curator.internal.access.StudentAccessDtos.ClaimDto;
import ua.vtc.rozklad.core.curator.internal.access.StudentAccessDtos.ClaimState;
import ua.vtc.rozklad.core.curator.internal.access.StudentAccessDtos.CountsDto;
import ua.vtc.rozklad.core.curator.internal.access.StudentAccessDtos.GroupAccessDto;
import ua.vtc.rozklad.core.curator.internal.access.StudentAccessDtos.GroupRefDto;
import ua.vtc.rozklad.core.curator.internal.access.StudentAccessDtos.StudentAccessDto;
import ua.vtc.rozklad.core.curator.internal.access.StudentAccessDtos.StudentDto;
import ua.vtc.rozklad.core.curator.internal.access.StudentAccessDtos.TelegramState;
import ua.vtc.rozklad.core.curator.internal.access.StudentAccessService;
import ua.vtc.rozklad.core.identity.AccountProvisioning.AccountState;
import ua.vtc.rozklad.core.shared.error.NotFoundException;
import ua.vtc.rozklad.core.support.TestJwts;
import ua.vtc.rozklad.core.support.WebSliceTestConfiguration;

/**
 * HTTP contract of the access panel and the curator's claim code: JSON shape, no caching, the code formatted for
 * the slip, 404 outside the caller's groups, the contingent's 409 passed through, students and services refused.
 */
@WebMvcTest({CuratorAccessController.class, CuratorClaimController.class})
@Import(WebSliceTestConfiguration.class)
class CuratorAccessControllersTest {

    private static final UUID GROUP = UUID.randomUUID();
    private static final UUID STUDENT = UUID.randomUUID();
    private static final Instant EXPIRES = Instant.parse("2026-11-23T08:00:00Z");

    @Autowired
    private MockMvc mockMvc;

    @MockitoBean
    private JwtDecoder jwtDecoder;

    @MockitoBean
    private StudentAccessService access;

    @Test
    void thePanelIsNeverCachedAndCarriesStagesCountsAndTelegram() throws Exception {
        given(access.panel(eq(GROUP), any())).willReturn(new GroupAccessDto(new GroupRefDto(GROUP, "4КІ1"),
                LocalDate.of(2026, 11, 20), new CountsDto(1, 0, 1, 0, 0, 0), TelegramState.CHECKED,
                List.of(new StudentAccessDto(new StudentDto(STUDENT, "Зразкова Н.", "Зразкова Ніна"),
                        AccessStage.INVITED, AccountState.NONE, false,
                        new ClaimDto(ClaimState.OPEN, EXPIRES, EXPIRES.minusSeconds(3600)), false))));

        mockMvc.perform(get("/api/me/curator/groups/{id}/students/access", GROUP).with(TestJwts.teacher()))
                .andExpect(status().isOk())
                .andExpect(header().string("Cache-Control", Matchers.containsString("no-store")))
                .andExpect(jsonPath("$.group.code").value("4КІ1"))
                .andExpect(jsonPath("$.asOf").value("2026-11-20"))
                .andExpect(jsonPath("$.counts.invited").value(1))
                .andExpect(jsonPath("$.telegram").value("CHECKED"))
                .andExpect(jsonPath("$.students[0].stage").value("INVITED"))
                .andExpect(jsonPath("$.students[0].account").value("NONE"))
                .andExpect(jsonPath("$.students[0].hasEmail").value(false))
                .andExpect(jsonPath("$.students[0].claim.state").value("OPEN"))
                .andExpect(jsonPath("$.students[0].claim.code").doesNotExist())
                .andExpect(jsonPath("$.students[0].telegram").value(false));
    }

    @Test
    void aForeignGroupIs404() throws Exception {
        given(access.panel(eq(GROUP), any())).willThrow(new NotFoundException("Групу не знайдено."));

        mockMvc.perform(get("/api/me/curator/groups/{id}/students/access", GROUP).with(TestJwts.teacher()))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.type").value("urn:rozklad:problem:not-found"));
    }

    @Test
    void theCuratorGetsTheCodeOnceFormattedForTheSlip() throws Exception {
        given(access.issueClaim(eq(STUDENT), any())).willReturn(new IssuedClaim(UUID.randomUUID(), STUDENT,
                "7KD2MQX4PA", "Зразкова Ніна", "4КІ1", EXPIRES, 0));

        mockMvc.perform(post("/api/me/curator/students/{id}/claim-code", STUDENT).with(TestJwts.teacher()))
                .andExpect(status().isCreated())
                .andExpect(header().string("Cache-Control", Matchers.containsString("no-store")))
                .andExpect(jsonPath("$.code").value("7KD2MQX4PA"))
                .andExpect(jsonPath("$.formattedCode").value("7KD2M-QX4PA"))
                .andExpect(jsonPath("$.studentName").value("Зразкова Ніна"))
                .andExpect(jsonPath("$.groupCode").value("4КІ1"));
        then(access).should().issueClaim(eq(STUDENT),
                org.mockito.ArgumentMatchers.argThat(user -> "krentsin".equals(user.username())));
    }

    @Test
    void aStudentWhoAlreadySignedInIsA409WithTheContingentsCode() throws Exception {
        ProblemDetail body = ProblemDetail.forStatusAndDetail(HttpStatus.CONFLICT, "Студент уже входить.");
        body.setProperty("code", "STUDENT_ALREADY_SIGNED_IN");
        given(access.issueClaim(eq(STUDENT), any()))
                .willThrow(new ErrorResponseException(HttpStatus.CONFLICT, body, null));

        mockMvc.perform(post("/api/me/curator/students/{id}/claim-code", STUDENT).with(TestJwts.teacher()))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("STUDENT_ALREADY_SIGNED_IN"));
    }

    @Test
    void studentsAndServicesAreRefused() throws Exception {
        mockMvc.perform(get("/api/me/curator/groups/{id}/students/access", GROUP)
                        .with(TestJwts.user(UUID.randomUUID(), "student1", "STUDENT")))
                .andExpect(status().isForbidden());
        mockMvc.perform(post("/api/me/curator/students/{id}/claim-code", STUDENT)
                        .with(TestJwts.user(UUID.randomUUID(), "student1", "STUDENT")))
                .andExpect(status().isForbidden());
        mockMvc.perform(post("/api/me/curator/students/{id}/claim-code", STUDENT).with(TestJwts.service()))
                .andExpect(status().isForbidden());
        mockMvc.perform(post("/api/me/curator/students/{id}/claim-code", STUDENT))
                .andExpect(status().isUnauthorized());
        then(access).shouldHaveNoInteractions();
    }
}
