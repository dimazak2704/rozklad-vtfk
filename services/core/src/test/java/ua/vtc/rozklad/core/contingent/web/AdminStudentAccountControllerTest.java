package ua.vtc.rozklad.core.contingent.web;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.BDDMockito.given;
import static org.mockito.BDDMockito.then;
import static org.mockito.Mockito.never;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.net.URI;
import java.util.EnumMap;
import java.util.List;
import java.util.Map;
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
import ua.vtc.rozklad.core.contingent.internal.account.StudentAccountDtos.AccountAction;
import ua.vtc.rozklad.core.contingent.internal.account.StudentAccountDtos.GroupAccountStatesDto;
import ua.vtc.rozklad.core.contingent.internal.account.StudentAccountDtos.GroupAccountsDto;
import ua.vtc.rozklad.core.contingent.internal.account.StudentAccountDtos.StudentAccountDto;
import ua.vtc.rozklad.core.contingent.internal.account.StudentAccountDtos.StudentAccountRowDto;
import ua.vtc.rozklad.core.contingent.internal.account.StudentAccountDtos.StudentAccountStateDto;
import ua.vtc.rozklad.core.contingent.internal.account.StudentAccountService;
import ua.vtc.rozklad.core.identity.AccountProvisioning.AccountState;
import ua.vtc.rozklad.core.shared.error.BusinessRuleException;
import ua.vtc.rozklad.core.support.TestJwts;
import ua.vtc.rozklad.core.support.WebSliceTestConfiguration;

/**
 * HTTP contract of the student account endpoints: {@code PUT /api/admin/students/{id}/account} (validation, the 409
 * code, security) and the grants of lane 1-3a (dry run by default, the JSON shape, error codes, admin only).
 */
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

    @MockitoBean
    private StudentAccountService accounts;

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

    @Test
    void aGroupGrantIsADryRunUnlessAskedOtherwise() throws Exception {
        UUID group = UUID.randomUUID();
        given(accounts.grantGroup(group, true, "admin")).willReturn(groupDto(group, true));
        given(accounts.grantGroup(group, false, "admin")).willReturn(groupDto(group, false));

        mockMvc.perform(post("/api/admin/groups/{id}/student-accounts", group).with(TestJwts.admin()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.dryRun").value(true))
                .andExpect(jsonPath("$.groupCode").value("4КІ1"))
                .andExpect(jsonPath("$.counts.CREATE").value(1))
                .andExpect(jsonPath("$.counts.STAFF_EMAIL").value(0))
                .andExpect(jsonPath("$.students[0].action").value("CREATE"))
                .andExpect(jsonPath("$.students[0].accountState").value("NONE"))
                .andExpect(jsonPath("$.students[0].problem").doesNotExist());
        mockMvc.perform(post("/api/admin/groups/{id}/student-accounts", group).param("dryRun", "false")
                        .with(TestJwts.admin()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.dryRun").value(false));
    }

    @Test
    void theRosterStatesAreRead() throws Exception {
        UUID group = UUID.randomUUID();
        given(accounts.groupStates(group)).willReturn(new GroupAccountStatesDto(group, "4КІ1",
                List.of(new StudentAccountStateDto(STUDENT, ACCOUNT, AccountState.SIGNED_IN))));

        mockMvc.perform(get("/api/admin/groups/{id}/student-accounts", group).with(TestJwts.admin()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.students[0].studentId").value(STUDENT.toString()))
                .andExpect(jsonPath("$.students[0].accountState").value("SIGNED_IN"));
    }

    @Test
    void oneStudentIsGrantedAndSwitchedOff() throws Exception {
        given(accounts.grant(STUDENT, "admin")).willReturn(new StudentAccountDto(STUDENT, ACCOUNT,
                AccountState.GRANTED, AccountAction.CREATE, 1));
        given(accounts.revoke(STUDENT, "admin")).willReturn(new StudentAccountDto(STUDENT, ACCOUNT,
                AccountState.DISABLED, AccountAction.DISABLE, 1));

        mockMvc.perform(post("/api/admin/students/{id}/account", STUDENT).with(TestJwts.admin()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.accountId").value(ACCOUNT.toString()))
                .andExpect(jsonPath("$.accountState").value("GRANTED"))
                .andExpect(jsonPath("$.action").value("CREATE"))
                .andExpect(jsonPath("$.version").value(1));
        mockMvc.perform(delete("/api/admin/students/{id}/account", STUDENT).with(TestJwts.admin()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.accountState").value("DISABLED"));
    }

    @Test
    void aGrantRefusalKeepsItsCode() throws Exception {
        given(accounts.grant(STUDENT, "admin")).willThrow(new BusinessRuleException("STUDENT_EMAIL_REQUIRED",
                "Вкажіть e-mail студента."));

        mockMvc.perform(post("/api/admin/students/{id}/account", STUDENT).with(TestJwts.admin()))
                .andExpect(status().isUnprocessableContent())
                .andExpect(jsonPath("$.code").value("STUDENT_EMAIL_REQUIRED"));
    }

    @Test
    void onlyTheAdminGrants() throws Exception {
        UUID group = UUID.randomUUID();
        mockMvc.perform(post("/api/admin/groups/{id}/student-accounts", group)).andExpect(status().isUnauthorized());
        mockMvc.perform(post("/api/admin/groups/{id}/student-accounts", group).with(TestJwts.teacher()))
                .andExpect(status().isForbidden());
        mockMvc.perform(post("/api/admin/students/{id}/account", STUDENT)
                .with(TestJwts.user(ACCOUNT, "student1", "STUDENT"))).andExpect(status().isForbidden());
        mockMvc.perform(delete("/api/admin/students/{id}/account", STUDENT).with(TestJwts.service()))
                .andExpect(status().isForbidden());
        then(accounts).shouldHaveNoInteractions();
    }

    private static GroupAccountsDto groupDto(UUID group, boolean dryRun) {
        Map<AccountAction, Integer> counts = new EnumMap<>(AccountAction.class);
        for (AccountAction action : AccountAction.values()) {
            counts.put(action, action == AccountAction.CREATE ? 1 : 0);
        }
        return new GroupAccountsDto(group, "4КІ1", dryRun, counts, List.of(new StudentAccountRowDto(STUDENT,
                "Зразкова", "Ніна", null, "zrazkova@college.test", null, AccountState.NONE, AccountAction.CREATE,
                null)));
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
