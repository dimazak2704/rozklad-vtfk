package ua.vtc.rozklad.core.assist.web;

import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.BDDMockito.given;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.time.Instant;
import java.util.EnumMap;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.json.JsonCompareMode;
import org.springframework.test.web.servlet.MockMvc;
import ua.vtc.rozklad.core.assist.AssistMode;
import ua.vtc.rozklad.core.assist.AssistPurpose;
import ua.vtc.rozklad.core.assist.internal.AssistDtos.AiCapabilities;
import ua.vtc.rozklad.core.assist.internal.AssistDtos.CapabilitiesDto;
import ua.vtc.rozklad.core.assist.internal.AssistDtos.PurposeDto;
import ua.vtc.rozklad.core.assist.internal.AssistDtos.PurposeSwitch;
import ua.vtc.rozklad.core.assist.internal.AssistDtos.PurposesDto;
import ua.vtc.rozklad.core.assist.internal.AssistDtos.PurposesUpdate;
import ua.vtc.rozklad.core.assist.internal.AssistOverview;
import ua.vtc.rozklad.core.support.TestJwts;
import ua.vtc.rozklad.core.support.WebSliceTestConfiguration;

/** {@code GET /api/capabilities} and {@code /api/admin/assist/purposes}: JSON shape, roles, validation. */
@WebMvcTest({CapabilitiesController.class, AdminAssistPurposeController.class})
@Import(WebSliceTestConfiguration.class)
class AssistControllersTest {

    @Autowired
    private MockMvc mockMvc;

    @MockitoBean
    private JwtDecoder jwtDecoder;

    @MockitoBean
    private AssistOverview overview;

    private static CapabilitiesDto capabilities() {
        Map<AssistPurpose, AssistMode> purposes = new EnumMap<>(AssistPurpose.class);
        for (AssistPurpose purpose : AssistPurpose.values()) {
            purposes.put(purpose, purpose.defaultEnabled() ? AssistMode.DEMO : AssistMode.OFF);
        }
        return new CapabilitiesDto(new AiCapabilities(AssistMode.DEMO, purposes));
    }

    private static PurposesDto purposes() {
        return new PurposesDto(9, AssistMode.DEMO, List.of(
                new PurposeDto(AssistPurpose.STUDENT_LIST_LAYOUT, AssistPurpose.STUDENT_LIST_LAYOUT.title(), true,
                        true, false, AssistMode.DEMO, Instant.parse("2026-11-20T08:00:00Z"), "admin"),
                new PurposeDto(AssistPurpose.GROUP_SUMMARY, AssistPurpose.GROUP_SUMMARY.title(), false, false, true,
                        AssistMode.OFF, null, null)));
    }

    @Test
    void capabilitiesForEveryHumanRoleAndNeverCached() throws Exception {
        given(overview.capabilities()).willReturn(capabilities());
        for (var token : List.of(TestJwts.teacher(), TestJwts.admin(),
                TestJwts.user(TestJwts.ADMIN_ID, "student1", "STUDENT"))) {
            mockMvc.perform(get("/api/capabilities").with(token))
                    .andExpect(status().isOk())
                    .andExpect(header().string("Cache-Control", "no-store"))
                    .andExpect(jsonPath("$.ai.mode").value("DEMO"))
                    .andExpect(jsonPath("$.ai.purposes.STUDENT_LIST_LAYOUT").value("DEMO"))
                    .andExpect(jsonPath("$.ai.purposes.GROUP_SUMMARY").value("OFF"))
                    .andExpect(jsonPath("$.ai.purposes.length()").value(AssistPurpose.values().length));
        }
    }

    @Test
    void capabilitiesNeedASignedInHuman() throws Exception {
        mockMvc.perform(get("/api/capabilities")).andExpect(status().isUnauthorized());
        mockMvc.perform(get("/api/capabilities").with(TestJwts.service())).andExpect(status().isForbidden());
        verifyNoInteractions(overview);
    }

    @Test
    void adminReadsThePurposeList() throws Exception {
        given(overview.purposes()).willReturn(purposes());
        mockMvc.perform(get("/api/admin/assist/purposes").with(TestJwts.admin()))
                .andExpect(status().isOk())
                .andExpect(content().json("""
                        {"version":9,"providerMode":"DEMO","purposes":[
                          {"purpose":"STUDENT_LIST_LAYOUT","title":"Розпізнавання структури списку групи",
                           "enabled":true,"defaultEnabled":true,"studentData":false,"mode":"DEMO",
                           "updatedAt":"2026-11-20T08:00:00Z","updatedBy":"admin"},
                          {"purpose":"GROUP_SUMMARY","title":"Тижневий огляд групи для куратора","enabled":false,
                           "defaultEnabled":false,"studentData":true,"mode":"OFF","updatedAt":null,"updatedBy":null}]}
                        """, JsonCompareMode.STRICT));
        mockMvc.perform(get("/api/admin/assist/purposes").with(TestJwts.teacher())).andExpect(status().isForbidden());
    }

    @Test
    void adminSwitchesPurposesWithTheVersionTheyRead() throws Exception {
        given(overview.update(eq(new PurposesUpdate(9L, List.of(
                new PurposeSwitch(AssistPurpose.GROUP_SUMMARY, true)))),
                eq("admin"))).willReturn(purposes());
        mockMvc.perform(put("/api/admin/assist/purposes").with(TestJwts.admin())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"version\":9,\"purposes\":[{\"purpose\":\"GROUP_SUMMARY\",\"enabled\":true}]}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.version").value(9));
    }

    @Test
    void invalidSwitchListsAreRejectedBeforeTheService() throws Exception {
        for (String body : List.of(
                "{\"purposes\":[{\"purpose\":\"GROUP_SUMMARY\",\"enabled\":true}]}",
                "{\"version\":1,\"purposes\":[]}",
                "{\"version\":1,\"purposes\":[{\"purpose\":\"GROUP_SUMMARY\"}]}",
                "{\"version\":1,\"purposes\":[{\"purpose\":\"UNKNOWN\",\"enabled\":true}]}",
                "{\"version\":-1,\"purposes\":[{\"purpose\":\"GROUP_SUMMARY\",\"enabled\":true}]}")) {
            mockMvc.perform(put("/api/admin/assist/purposes").with(TestJwts.admin())
                            .contentType(MediaType.APPLICATION_JSON).content(body))
                    .andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.errors").isArray());
        }
        verifyNoInteractions(overview);
    }
}
