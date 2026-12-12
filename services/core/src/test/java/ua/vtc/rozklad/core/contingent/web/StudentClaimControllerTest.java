package ua.vtc.rozklad.core.contingent.web;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.BDDMockito.given;
import static org.mockito.BDDMockito.then;
import static org.mockito.Mockito.never;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.time.Instant;
import java.util.UUID;
import org.hamcrest.Matchers;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest;
import org.springframework.context.annotation.Import;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import ua.vtc.rozklad.core.contingent.StudentClaims.ClaimState;
import ua.vtc.rozklad.core.contingent.StudentClaims.ClaimView;
import ua.vtc.rozklad.core.contingent.StudentClaims.IssuedClaim;
import ua.vtc.rozklad.core.contingent.internal.claim.StudentClaimService;
import ua.vtc.rozklad.core.contingent.internal.claim.StudentClaimService.ClaimStatus;
import ua.vtc.rozklad.core.support.TestJwts;
import ua.vtc.rozklad.core.support.WebSliceTestConfiguration;

/** HTTP contract of {@code /api/admin/students/{id}/claim-code}: the slip, no caching, the version, admin only. */
@WebMvcTest(StudentClaimController.class)
@Import(WebSliceTestConfiguration.class)
class StudentClaimControllerTest {

    private static final UUID STUDENT = UUID.randomUUID();
    private static final UUID CLAIM = UUID.randomUUID();
    private static final Instant EXPIRES = Instant.parse("2026-11-23T08:00:00Z");

    @Autowired
    private MockMvc mockMvc;

    @MockitoBean
    private JwtDecoder jwtDecoder;

    @MockitoBean
    private StudentClaimService claims;

    @Test
    void theAdminGetsTheCodeOnceAndItIsNeverCached() throws Exception {
        given(claims.issue(STUDENT, "admin")).willReturn(new IssuedClaim(CLAIM, STUDENT, "7KD2MQX4PA",
                "Зразкова Ніна", "4КІ1", EXPIRES, 0));

        mockMvc.perform(post("/api/admin/students/{id}/claim-code", STUDENT).with(TestJwts.admin()))
                .andExpect(status().isCreated())
                .andExpect(header().string("Cache-Control", Matchers.containsString("no-store")))
                .andExpect(jsonPath("$.code").value("7KD2MQX4PA"))
                .andExpect(jsonPath("$.formattedCode").value("7KD2M-QX4PA"))
                .andExpect(jsonPath("$.groupCode").value("4КІ1"))
                .andExpect(jsonPath("$.version").value(0));
    }

    @Test
    void theStatusShowsTheStudentAndTheLatestCodeWithoutTheCode() throws Exception {
        given(claims.status(STUDENT)).willReturn(new ClaimStatus(STUDENT, "Зразкова", "Ніна", null, "4КІ1",
                new ClaimView(CLAIM, STUDENT, ClaimState.USED, EXPIRES, EXPIRES.minusSeconds(3600), "admin", 0, true)));

        mockMvc.perform(get("/api/admin/students/{id}/claim-code", STUDENT).with(TestJwts.admin()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.claim.state").value("USED"))
                .andExpect(jsonPath("$.claim.code").doesNotExist())
                .andExpect(jsonPath("$.lastName").value("Зразкова"));
    }

    @Test
    void revokeNeedsTheVersion() throws Exception {
        mockMvc.perform(delete("/api/admin/students/{id}/claim-code", STUDENT).with(TestJwts.admin()))
                .andExpect(status().isBadRequest());
        mockMvc.perform(delete("/api/admin/students/{id}/claim-code", STUDENT).param("version", "2")
                .with(TestJwts.admin())).andExpect(status().isNoContent());
        then(claims).should().revoke(eq(STUDENT), eq(2L), eq("admin"));
    }

    @Test
    void neitherATeacherNorACuratorNorAStudentMayIssue() throws Exception {
        mockMvc.perform(post("/api/admin/students/{id}/claim-code", STUDENT)).andExpect(status().isUnauthorized());
        // куратор групи — теж TEACHER: у хвилі 1 коди видає лише адміністратор (DEC-21)
        mockMvc.perform(post("/api/admin/students/{id}/claim-code", STUDENT).with(TestJwts.teacher()))
                .andExpect(status().isForbidden());
        mockMvc.perform(post("/api/admin/students/{id}/claim-code", STUDENT)
                .with(TestJwts.user(UUID.randomUUID(), "student1", "STUDENT"))).andExpect(status().isForbidden());
        mockMvc.perform(delete("/api/admin/students/{id}/claim-code", STUDENT).param("version", "0")
                .with(TestJwts.teacher())).andExpect(status().isForbidden());
        then(claims).should(never()).issue(any(), any());
        then(claims).should(never()).revoke(any(), anyLong(), any());
    }
}
