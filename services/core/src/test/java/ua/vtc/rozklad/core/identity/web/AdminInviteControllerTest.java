package ua.vtc.rozklad.core.identity.web;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.BDDMockito.given;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.verifyNoMoreInteractions;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import ua.vtc.rozklad.core.catalog.TeacherRef;
import ua.vtc.rozklad.core.identity.internal.ActingAdmin;
import ua.vtc.rozklad.core.identity.internal.IdentityProblems;
import ua.vtc.rozklad.core.identity.internal.InviteDtos.InviteCreatedDto;
import ua.vtc.rozklad.core.identity.internal.InviteService;
import ua.vtc.rozklad.core.support.TestJwts;
import ua.vtc.rozklad.core.support.WebSliceTestConfiguration;

/**
 * {@code /api/admin/invites}: the optional e-mail is validated before the service sees it; a dispatcher reads the
 * invites but cannot create one.
 */
@WebMvcTest(AdminInviteController.class)
@Import(WebSliceTestConfiguration.class)
class AdminInviteControllerTest {

    private static final UUID TEACHER = UUID.fromString("01a1b8ff-0000-7000-8000-000000000001");
    private static final UUID INVITE = UUID.fromString("0b0e5c1e-0000-4000-8000-000000000077");
    private static final String TOO_LONG = "a".repeat(64) + "@" + "b".repeat(63) + "." + "c".repeat(63) + "."
            + "d".repeat(63) + ".vtc.vn.ua";

    @Autowired
    private MockMvc mockMvc;

    @MockitoBean
    private JwtDecoder jwtDecoder;

    @MockitoBean
    private InviteService invites;

    @MockitoBean
    private ActingAdmin actingAdmin;

    @Test
    void anInviteWithAnEmailPassesTheAddressOn() throws Exception {
        given(invites.create(TEACHER, "krentsin@vtc.vn.ua", "admin")).willReturn(new InviteCreatedDto(INVITE,
                "token", "http://localhost:5180/invite/token", Instant.parse("2026-11-26T10:00:00Z"),
                new TeacherRef(TEACHER, "Кренцін М.Д.", "Кренцін Микола Дмитрович"), "krentsin@vtc.vn.ua"));

        mockMvc.perform(post("/api/admin/invites").with(TestJwts.admin()).contentType(MediaType.APPLICATION_JSON)
                        .content(body("krentsin@vtc.vn.ua")))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.email").value("krentsin@vtc.vn.ua"));
    }

    @Test
    void aBadOrTooLongAddressIs400() throws Exception {
        for (String email : new String[] {"not-an-address", TOO_LONG}) {
            mockMvc.perform(post("/api/admin/invites").with(TestJwts.admin()).contentType(MediaType.APPLICATION_JSON)
                            .content(body(email)))
                    .andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.errors[?(@.field == 'email')]").exists());
        }
        verifyNoInteractions(invites);
    }

    @Test
    void aTakenAddressIs409() throws Exception {
        given(invites.create(eq(TEACHER), any(), any())).willThrow(IdentityProblems.accessConflict("EMAIL_TAKEN",
                "Ця адреса вже має доступ."));

        mockMvc.perform(post("/api/admin/invites").with(TestJwts.admin()).contentType(MediaType.APPLICATION_JSON)
                        .content(body("dispatcher@vtc.vn.ua")))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("EMAIL_TAKEN"));
    }

    @Test
    void aDispatcherListsInvitesButCannotCreateOne() throws Exception {
        given(invites.list(TEACHER)).willReturn(List.of());
        var dispatcher = TestJwts.user(UUID.fromString("a0000000-0000-4000-8000-000000000021"), "dispatcher",
                "DISPATCHER");

        mockMvc.perform(get("/api/admin/invites").param("teacherId", TEACHER.toString()).with(dispatcher))
                .andExpect(status().isOk());
        mockMvc.perform(post("/api/admin/invites").with(dispatcher).contentType(MediaType.APPLICATION_JSON)
                        .content(body("krentsin@vtc.vn.ua")))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.title").value("Доступ заборонено"));
        verify(invites).list(TEACHER);
        verifyNoMoreInteractions(invites);
    }

    private static String body(String email) {
        return "{\"teacherId\":\"" + TEACHER + "\",\"email\":\"" + email + "\"}";
    }
}
