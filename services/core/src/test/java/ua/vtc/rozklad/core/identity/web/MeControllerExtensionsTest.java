package ua.vtc.rozklad.core.identity.web;

import static org.mockito.BDDMockito.given;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.core.annotation.Order;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.json.JsonCompareMode;
import org.springframework.test.web.servlet.MockMvc;
import ua.vtc.rozklad.core.identity.CurrentUserService;
import ua.vtc.rozklad.core.identity.ProfileContribution;
import ua.vtc.rozklad.core.identity.UserProfile;
import ua.vtc.rozklad.core.identity.UserProfileContributor;
import ua.vtc.rozklad.core.shared.security.CurrentUser;
import ua.vtc.rozklad.core.support.TestJwts;
import ua.vtc.rozklad.core.support.WebSliceTestConfiguration;

/** {@code GET /api/me} with profile contributors: their values are merged under {@code extensions}. */
@WebMvcTest(MeController.class)
@Import({WebSliceTestConfiguration.class, MeControllerExtensionsTest.Contributors.class})
class MeControllerExtensionsTest {

    private static final UUID GROUP_ID = UUID.fromString("0b000000-0000-4000-8000-000000000001");

    @Autowired
    private MockMvc mockMvc;

    @MockitoBean
    private JwtDecoder jwtDecoder;

    @MockitoBean
    private CurrentUserService currentUser;

    @Test
    void twoContributionsAreMergedInContributorOrderAndAbsentOnesAreLeftOut() throws Exception {
        given(currentUser.profile()).willReturn(new UserProfile(TestJwts.KRENTSIN_ID, "krentsin", List.of("TEACHER"),
                null));
        given(currentUser.require()).willReturn(new CurrentUser(TestJwts.KRENTSIN_ID, "krentsin", Set.of("TEACHER")));

        mockMvc.perform(get("/api/me").with(TestJwts.teacher()))
                .andExpect(status().isOk())
                .andExpect(content().json("""
                        {"userId":"%s","username":"krentsin","roles":["TEACHER"],"teacher":null,
                         "extensions":{"curatedGroups":[{"id":"%s","code":"4КІ1"}],
                                       "caller":{"username":"krentsin"}}}
                        """.formatted(TestJwts.KRENTSIN_ID, GROUP_ID), JsonCompareMode.STRICT))
                .andExpect(jsonPath("$.extensions.student").doesNotExist());
    }

    @TestConfiguration(proxyBeanMethods = false)
    static class Contributors {

        @Bean
        @Order(1)
        UserProfileContributor curatedGroups() {
            return user -> new ProfileContribution("curatedGroups", List.of(new GroupRef(GROUP_ID, "4КІ1")));
        }

        @Bean
        @Order(2)
        UserProfileContributor caller() {
            return user -> new ProfileContribution("caller", Map.of("username", user.username()));
        }

        @Bean
        @Order(3)
        UserProfileContributor student() {
            return user -> ProfileContribution.absent("student");
        }
    }

    record GroupRef(UUID id, String code) {
    }
}
