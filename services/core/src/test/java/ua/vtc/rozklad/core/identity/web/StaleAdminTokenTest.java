package ua.vtc.rozklad.core.identity.web;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.BDDMockito.given;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.JwtRequestPostProcessor;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import ua.vtc.rozklad.core.catalog.CatalogQueries;
import ua.vtc.rozklad.core.catalog.Teacher;
import ua.vtc.rozklad.core.catalog.TeacherRepository;
import ua.vtc.rozklad.core.identity.Invite;
import ua.vtc.rozklad.core.identity.InviteRepository;
import ua.vtc.rozklad.core.identity.internal.AccessService;
import ua.vtc.rozklad.core.identity.internal.AccountEmails;
import ua.vtc.rozklad.core.identity.internal.AccountLinkLocks;
import ua.vtc.rozklad.core.identity.internal.ActingAdmin;
import ua.vtc.rozklad.core.identity.internal.FakeIdentityProvider;
import ua.vtc.rozklad.core.identity.internal.IdentityProperties;
import ua.vtc.rozklad.core.identity.internal.IdentityProvider.Account;
import ua.vtc.rozklad.core.identity.internal.InviteService;
import ua.vtc.rozklad.core.identity.internal.TeacherAccountService;
import ua.vtc.rozklad.core.shared.AppProperties;
import ua.vtc.rozklad.core.support.TestJwts;
import ua.vtc.rozklad.core.support.WebSliceTestConfiguration;

/**
 * An admin whose access was revoked, or who is not an admin any more, still holds a token with the role ADMIN until
 * it expires. With it he may not change anybody's access: the real controllers and services over an in-memory
 * sign-in service.
 */
@WebMvcTest({AdminAccessController.class, AdminInviteController.class, AdminTeacherAccountController.class})
@Import({WebSliceTestConfiguration.class, ActingAdmin.class, AccessService.class, InviteService.class,
        TeacherAccountService.class, AccountEmails.class, FakeIdentityProvider.class})
@EnableConfigurationProperties({IdentityProperties.class, AppProperties.class})
class StaleAdminTokenTest {

    @Autowired
    private MockMvc mockMvc;

    @Autowired
    private FakeIdentityProvider auth;

    @MockitoBean
    private JwtDecoder jwtDecoder;

    @MockitoBean
    private TeacherRepository teachers;

    @MockitoBean
    private InviteRepository invites;

    @MockitoBean
    private CatalogQueries catalog;

    @MockitoBean
    private AccountLinkLocks locks;

    private final Teacher teacher = new Teacher("Кренцін", "Кренцін М.Д.", "Кренцін");
    private UUID owner;
    private UUID caller;

    @BeforeEach
    void setUp() {
        owner = auth.usableAdmin("owner-" + UUID.randomUUID());
        caller = auth.usableAdmin("caller-" + UUID.randomUUID());
        given(teachers.findById(teacher.getId())).willReturn(Optional.of(teacher));
        given(teachers.existsById(teacher.getId())).willReturn(true);
        given(invites.save(any(Invite.class))).willAnswer(call -> call.getArgument(0));
    }

    @Test
    void aRevokedAdminChangesNothingAndStaysRevoked() throws Exception {
        auth.revoke(caller);

        everyChangeIsRefused();

        assertThat(auth.findUser(caller)).hasValueSatisfying(account -> {
            assertThat(account.revoked()).isTrue();
            assertThat(account.enabled()).isFalse();
        });
    }

    @Test
    void aDemotedAdminChangesNothingAndGetsTheRoleBackFromNobodyButAnAdmin() throws Exception {
        auth.setRoles(caller, Set.of("DISPATCHER"));

        everyChangeIsRefused();

        assertThat(auth.findUser(caller).map(Account::roles)).contains(Set.of("DISPATCHER"));
    }

    @Test
    void aDeletedAccountChangesNothing() throws Exception {
        auth.deleteUser(caller);

        refused(patch("/api/admin/access/{id}", owner).content("{\"displayName\":\"Хтось\"}"));
    }

    @Test
    void anAdminStillRestoresUpdatesAndTakesAPasswordLink() throws Exception {
        UUID other = auth.usableAdmin("other-" + UUID.randomUUID());
        auth.revoke(other);

        as(post("/api/admin/access/{id}/restore", other)).andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("ACTIVE"));
        as(patch("/api/admin/access/{id}", other).content("{\"displayName\":\"Завуч\"}")).andExpect(status().isOk())
                .andExpect(jsonPath("$.displayName").value("Завуч"));
        as(post("/api/admin/access/{id}/password-link", other)).andExpect(status().isCreated());
        as(post("/api/admin/invites").content("{\"teacherId\":\"" + teacher.getId() + "\"}"))
                .andExpect(status().isCreated());
    }

    /** Reading is not a change: the list stays available to every office token, as before. */
    @Test
    void readingIsNotChecked() throws Exception {
        auth.revoke(caller);

        as(get("/api/admin/access")).andExpect(status().isOk());
        as(get("/api/admin/teachers/{id}/account", teacher.getId())).andExpect(status().isOk());
    }

    private void everyChangeIsRefused() throws Exception {
        int accounts = auth.count();
        refused(post("/api/admin/access/{id}/restore", caller));
        refused(patch("/api/admin/access/{id}", caller).content("{\"roles\":[\"ADMIN\"]}"));
        refused(post("/api/admin/access").content("""
                {"email":"second@vtc.vn.ua","displayName":"Другий","roles":["ADMIN"]}"""));
        refused(post("/api/admin/access/{id}/password-link", owner));
        refused(post("/api/admin/access/{id}/revoke", owner));
        refused(delete("/api/admin/access/{id}/google", owner));
        refused(post("/api/admin/invites").content("{\"teacherId\":\"" + teacher.getId() + "\"}"));
        String ownerName = auth.findUser(owner).orElseThrow().username();
        refused(put("/api/admin/teachers/{id}/account", teacher.getId())
                .content("{\"username\":\"" + ownerName + "\"}"));
        refused(delete("/api/admin/teachers/{id}/account", teacher.getId()));

        assertThat(auth.count()).as("no new account").isEqualTo(accounts);
        assertThat(auth.findUser(owner)).hasValueSatisfying(account -> {
            assertThat(account.enabled()).isTrue();
            assertThat(account.roles()).isEqualTo(Set.of("ADMIN"));
        });
        assertThat(teacher.getAccountId()).isNull();
        verify(invites, never()).save(any());
    }

    private void refused(MockHttpServletRequestBuilder request) throws Exception {
        as(request).andExpect(status().isForbidden())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON))
                .andExpect(jsonPath("$.type").value("urn:rozklad:problem:forbidden"))
                .andExpect(jsonPath("$.detail").value("Ваш доступ змінено, тому виконати цю дію не можна. "
                        + "Увійдіть ще раз."));
    }

    /** The token was issued while the caller was an admin: it says ADMIN whatever happened since. */
    private ResultActions as(MockHttpServletRequestBuilder request) throws Exception {
        JwtRequestPostProcessor token = TestJwts.user(caller, "caller", "ADMIN");
        return mockMvc.perform(request.with(token).contentType(MediaType.APPLICATION_JSON));
    }
}
