package ua.vtc.rozklad.core.identity.internal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.test.web.client.ExpectedCount.once;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.content;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.header;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.method;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.requestTo;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withException;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withServerError;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withStatus;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withSuccess;

import java.net.SocketTimeoutException;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.test.web.client.MockRestServiceServer;
import org.springframework.web.ErrorResponseException;
import org.springframework.web.client.RestClient;
import ua.vtc.rozklad.core.identity.AccountProvisioning.AccountRequest;
import ua.vtc.rozklad.core.identity.AccountProvisioning.AccountState;
import ua.vtc.rozklad.core.identity.AccountProvisioning.ExistingAccount;
import ua.vtc.rozklad.core.identity.AccountProvisioning.Outcome;
import ua.vtc.rozklad.core.identity.AccountProvisioning.Provisioned;

/**
 * {@link AccountProvisioningImpl} against the internal accounts API of {@code auth}: the batch body and its per-item
 * outcomes, the retry after a timeout, 503 when {@code auth} fails, the state mapping, the e-mail lookup and the
 * idempotent switches.
 */
class AccountProvisioningImplTest {

    private static final String BASE = "http://auth.test/auth/internal";
    private static final UUID FIRST = UUID.fromString("a0000000-0000-4000-8000-000000000011");
    private static final UUID SECOND = UUID.fromString("a0000000-0000-4000-8000-000000000012");
    private static final UUID THIRD = UUID.fromString("a0000000-0000-4000-8000-000000000013");

    private MockRestServiceServer server;
    private AccountProvisioningImpl provisioning;

    @BeforeEach
    void setUp() {
        RestClient.Builder builder = RestClient.builder().baseUrl(BASE)
                .requestInterceptor(AccountsApiConfig.actorHeader());
        server = MockRestServiceServer.bindTo(builder).build();
        RestClient client = builder.build();
        provisioning = new AccountProvisioningImpl(new AuthServiceIdentityProvider(client), client);
    }

    @Test
    void aBatchSendsStudentAccountsWithoutPasswordsAndReportsEachOutcome() {
        server.expect(once(), requestTo(BASE + "/accounts/batch"))
                .andExpect(method(HttpMethod.POST))
                .andExpect(header("X-Actor", "rozklad-core"))
                .andExpect(content().json("""
                        {"accounts":[
                          {"id":"%s","email":"zrazkova@college.test","displayName":"Зразкова Ніна","roles":["STUDENT"],
                           "enabled":true},
                          {"id":"%s","email":"prykladna@college.test","displayName":"Прикладна Олена","roles":["STUDENT"],
                           "enabled":true},
                          {"id":"%s","email":"vzirets@college.test","displayName":"Взірець Іван","roles":["STUDENT"],
                           "enabled":true}]}""".formatted(FIRST, SECOND, THIRD), true))
                .andRespond(withSuccess("""
                        {"results":[
                          {"id":"%s","outcome":"CREATED","account":%s,"problem":null},
                          {"id":"%s","outcome":"EXISTING","account":%s,"problem":null},
                          {"id":"%s","outcome":"REFUSED","account":null,
                           "problem":{"type":"urn:rozklad:auth:email-taken","code":"email-taken","status":409}}]}
                        """.formatted(FIRST, account(FIRST, "[\"STUDENT\"]", true, null),
                        SECOND, account(SECOND, "[\"STUDENT\"]", true, "\"2026-11-19T08:00:00Z\""), THIRD),
                        MediaType.APPLICATION_JSON));

        List<Provisioned> results = provisioning.ensureAccounts(List.of(
                request(FIRST, "zrazkova@college.test", "Зразкова Ніна"),
                request(SECOND, "prykladna@college.test", "Прикладна Олена"),
                request(THIRD, "vzirets@college.test", "Взірець Іван")));

        assertThat(results).extracting(Provisioned::outcome)
                .containsExactly(Outcome.CREATED, Outcome.EXISTING, Outcome.REFUSED);
        assertThat(results).extracting(Provisioned::state)
                .containsExactly(AccountState.GRANTED, AccountState.SIGNED_IN, AccountState.NONE);
        assertThat(results.get(2).refusal()).isEqualTo("email-taken");
        assertThat(results.get(0).succeeded()).isTrue();
        server.verify();
    }

    @Test
    void anExistingIdWithoutTheRoleIsARefusal() {
        server.expect(once(), requestTo(BASE + "/accounts/batch")).andRespond(withSuccess("""
                {"results":[{"id":"%s","outcome":"EXISTING","account":%s}]}
                """.formatted(FIRST, account(FIRST, "[\"TEACHER\"]", true, null)), MediaType.APPLICATION_JSON));

        Provisioned result = provisioning.ensureAccounts(List.of(request(FIRST, "a@college.test", "Зразкова Ніна")))
                .getFirst();

        assertThat(result.outcome()).isEqualTo(Outcome.REFUSED);
        assertThat(result.refusal()).isEqualTo(Provisioned.ROLE_MISMATCH);
        assertThat(result.roles()).containsExactly("TEACHER");
    }

    @Test
    void aTimedOutBatchIsSentOnceMore() {
        server.expect(once(), requestTo(BASE + "/accounts/batch"))
                .andRespond(withException(new SocketTimeoutException("read timed out")));
        server.expect(once(), requestTo(BASE + "/accounts/batch")).andRespond(withSuccess("""
                {"results":[{"id":"%s","outcome":"EXISTING","account":%s}]}
                """.formatted(FIRST, account(FIRST, "[\"STUDENT\"]", true, null)), MediaType.APPLICATION_JSON));

        Provisioned result = provisioning.ensureAccounts(List.of(request(FIRST, "a@college.test", "Зразкова Ніна")))
                .getFirst();

        assertThat(result.outcome()).isEqualTo(Outcome.EXISTING);
        server.verify();
    }

    @Test
    void aFailingAuthIs503AndAMissingResultToo() {
        server.expect(once(), requestTo(BASE + "/accounts/batch")).andRespond(withServerError());

        assertThatThrownBy(() -> provisioning.ensureAccounts(List.of(request(FIRST, "a@college.test", "Ніна Зразкова"))))
                .isInstanceOfSatisfying(ErrorResponseException.class, error ->
                        assertThat(error.getStatusCode().value()).isEqualTo(503));

        server.reset();
        server.expect(once(), requestTo(BASE + "/accounts/batch"))
                .andRespond(withSuccess("{\"results\":[]}", MediaType.APPLICATION_JSON));
        assertThatThrownBy(() -> provisioning.ensureAccounts(List.of(request(FIRST, "a@college.test", "Ніна Зразкова"))))
                .isInstanceOfSatisfying(ErrorResponseException.class, error ->
                        assertThat(error.getStatusCode().value()).isEqualTo(503));
    }

    @Test
    void largeBatchesAreSplitAtTheLimitOfAuth() {
        List<AccountRequest> requests = new ArrayList<>();
        for (int i = 0; i < AccountProvisioningImpl.BATCH_SIZE + 1; i++) {
            requests.add(request(UUID.randomUUID(), "s" + i + "@college.test", "Зразкова Ніна"));
        }
        StringBuilder first = new StringBuilder("{\"results\":[");
        for (int i = 0; i < AccountProvisioningImpl.BATCH_SIZE; i++) {
            first.append(i == 0 ? "" : ",").append("{\"id\":\"%s\",\"outcome\":\"CREATED\"}"
                    .formatted(requests.get(i).accountId()));
        }
        server.expect(once(), requestTo(BASE + "/accounts/batch"))
                .andRespond(withSuccess(first.append("]}").toString(), MediaType.APPLICATION_JSON));
        server.expect(once(), requestTo(BASE + "/accounts/batch")).andRespond(withSuccess(
                "{\"results\":[{\"id\":\"%s\",\"outcome\":\"CREATED\"}]}".formatted(requests.getLast().accountId()),
                MediaType.APPLICATION_JSON));

        List<Provisioned> results = provisioning.ensureAccounts(requests);

        assertThat(results).hasSize(AccountProvisioningImpl.BATCH_SIZE + 1)
                .allMatch(result -> result.outcome() == Outcome.CREATED && result.state() == AccountState.GRANTED);
        server.verify();
    }

    @Test
    void statesMapEnabledSignInAndUnknownAccounts() {
        UUID unknown = UUID.randomUUID();
        server.expect(once(), requestTo(BASE + "/accounts?ids=" + FIRST + "," + SECOND + "," + THIRD + "," + unknown))
                .andRespond(withSuccess("[%s,%s,%s]".formatted(account(FIRST, "[\"STUDENT\"]", true, null),
                        account(SECOND, "[\"STUDENT\"]", true, "\"2026-11-19T08:00:00Z\""),
                        account(THIRD, "[\"STUDENT\"]", false, "\"2026-11-19T08:00:00Z\"")),
                        MediaType.APPLICATION_JSON));

        Map<UUID, AccountState> states = provisioning.states(List.of(FIRST, SECOND, THIRD, unknown));

        assertThat(states).containsExactly(Map.entry(FIRST, AccountState.GRANTED),
                Map.entry(SECOND, AccountState.SIGNED_IN), Map.entry(THIRD, AccountState.DISABLED),
                Map.entry(unknown, AccountState.NONE));
        assertThat(provisioning.states(List.of())).isEmpty();
    }

    @Test
    void emailsAreLookedUpOnceEachInLowerCase() {
        server.expect(once(), requestTo(BASE + "/accounts?email=teacher@college.test"))
                .andRespond(withSuccess("[%s]".formatted(account(FIRST, "[\"TEACHER\"]", true, null)),
                        MediaType.APPLICATION_JSON));
        server.expect(once(), requestTo(BASE + "/accounts?email=new@college.test"))
                .andRespond(withSuccess("[]", MediaType.APPLICATION_JSON));

        Map<String, ExistingAccount> found = provisioning.findByEmails(
                List.of("Teacher@College.test", "teacher@college.test ", "new@college.test", " "));

        assertThat(found).containsOnlyKeys("teacher@college.test");
        assertThat(found.get("teacher@college.test").isStaff()).isTrue();
        server.verify();
    }

    @Test
    void switchesAreIdempotentForUnknownAccountsAndLastAdminIs409() {
        server.expect(once(), requestTo(BASE + "/accounts/" + FIRST + "/revoke"))
                .andRespond(withStatus(HttpStatus.NOT_FOUND).contentType(MediaType.APPLICATION_PROBLEM_JSON)
                        .body("{\"type\":\"urn:rozklad:auth:not-found\"}"));
        server.expect(once(), requestTo(BASE + "/accounts/" + FIRST + "/enable"))
                .andExpect(content().json("{\"clearRevocation\":true}"))
                .andRespond(withStatus(HttpStatus.NOT_FOUND).contentType(MediaType.APPLICATION_PROBLEM_JSON)
                        .body("{\"type\":\"urn:rozklad:auth:not-found\"}"));
        server.expect(once(), requestTo(BASE + "/accounts/" + SECOND + "/revoke"))
                .andRespond(withStatus(HttpStatus.CONFLICT).contentType(MediaType.APPLICATION_PROBLEM_JSON)
                        .body("{\"type\":\"urn:rozklad:auth:last-admin\"}"));
        server.expect(once(), requestTo(BASE + "/accounts/" + THIRD + "/enable"))
                .andRespond(withServerError());

        provisioning.disable(FIRST);
        provisioning.enable(FIRST);
        assertThatThrownBy(() -> provisioning.disable(SECOND))
                .isInstanceOfSatisfying(ErrorResponseException.class, error -> {
                    assertThat(error.getStatusCode().value()).isEqualTo(409);
                    assertThat(error.getBody().getProperties()).containsEntry("code", "LAST_ADMIN");
                });
        assertThatThrownBy(() -> provisioning.enable(THIRD))
                .isInstanceOfSatisfying(ErrorResponseException.class, error ->
                        assertThat(error.getStatusCode().value()).isEqualTo(503));
        server.verify();
    }

    @Test
    void aRequestNeverPrintsTheEmailOrNameAndRefusesAnUnknownRole() {
        assertThat(request(FIRST, "zrazkova@college.test", "Зразкова Ніна").toString())
                .doesNotContain("zrazkova").doesNotContain("Ніна");
        assertThatThrownBy(() -> new AccountRequest(FIRST, "a@college.test", "Ніна", "SERVICE"))
                .isInstanceOf(IllegalArgumentException.class);
    }

    private static AccountRequest request(UUID id, String email, String name) {
        return new AccountRequest(id, email, name, "STUDENT");
    }

    private static String account(UUID id, String roles, boolean enabled, String lastLoginAt) {
        return """
                {"id":"%s","username":null,"email":"x@college.test","displayName":"Зразкова Ніна","roles":%s,
                 "enabled":%s,"disabledReason":%s,"hasPassword":false,"demo":false,"google":{"linked":false},
                 "lastLoginAt":%s}""".formatted(id, roles, enabled, enabled ? "null" : "\"REVOKED\"", lastLoginAt);
    }
}
