package ua.vtc.rozklad.auth.internal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.net.http.HttpResponse;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.stream.IntStream;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.jdbc.core.simple.JdbcClient;
import tools.jackson.databind.JsonNode;
import ua.vtc.rozklad.auth.support.AuthIntegrationTest;
import ua.vtc.rozklad.auth.support.Browser;
import ua.vtc.rozklad.auth.support.Browsers;
import ua.vtc.rozklad.auth.support.OidcClient;
import ua.vtc.rozklad.auth.support.TestAccounts;

/**
 * The STUDENT role on the internal accounts API (F-03): students are created without a password, never share an
 * account with a staff role (DEC-15, also enforced by the trigger of {@code V1_200}), are filtered in and out of the
 * lists with {@code role} / {@code excludeRole}, and are provisioned in idempotent batches. A student token is a
 * normal person token with {@code roles = [STUDENT]} and is refused by the own-password API.
 */
@AuthIntegrationTest
class InternalAccountsControllerIT {

    private static final String BASE = "/auth/internal/accounts";

    @Autowired
    private Browsers browsers;

    @Autowired
    private TestAccounts accounts;

    @Autowired
    private JdbcClient jdbc;

    private Browser core;
    private String bearer;

    @BeforeEach
    void setUp() {
        core = browsers.open();
        bearer = "Bearer " + OidcClient.serviceToken(core, "rozklad-core", AuthIntegrationTest.CORE_SECRET,
                "accounts.manage");
    }

    @Test
    void aStudentIsCreatedWithoutAPasswordAndNeverWithOne() {
        String marker = marker();
        UUID id = UUID.randomUUID();

        HttpResponse<String> created = put(id, student(marker + ".a@vtc.vn.ua", null));
        HttpResponse<String> withPassword = put(UUID.randomUUID(), student(marker + ".b@vtc.vn.ua",
                "Lviv-Rivne-Kharkiv-2026"));

        assertThat(created.statusCode()).as(created.body()).isEqualTo(201);
        JsonNode account = OidcClient.json(created.body());
        assertThat(roles(account)).containsExactly("STUDENT");
        assertThat(account.path("hasPassword").asBoolean()).isFalse();
        assertProblem(withPassword, 422, "student-google-only");
        assertThat(count("SELECT count(*) FROM account WHERE email = ?", marker + ".b@vtc.vn.ua")).isZero();
    }

    @Test
    void aStudentWithAStaffRoleIsRefusedOnCreateAndOnPatch() {
        String marker = marker();
        TestAccounts.Created student = accounts.grant("STUDENT", marker + ".s@vtc.vn.ua");
        TestAccounts.Created googleTeacher = accounts.grant("TEACHER", marker + ".t@vtc.vn.ua");
        TestAccounts.Created passwordTeacher = accounts.teacher();

        assertProblem(put(UUID.randomUUID(), """
                {"email":"%s.x@vtc.vn.ua","displayName":"Змішані ролі","roles":["STUDENT","TEACHER"]}"""
                .formatted(marker)), 409, "role-combination-forbidden");
        assertProblem(patch(student.id(), "{\"roles\":[\"STUDENT\",\"ADMIN\"]}"), 409, "role-combination-forbidden");
        assertProblem(patch(passwordTeacher.id(), "{\"roles\":[\"STUDENT\"]}"), 422, "student-google-only");

        HttpResponse<String> switched = patch(googleTeacher.id(), "{\"roles\":[\"STUDENT\"]}");
        assertThat(switched.statusCode()).as(switched.body()).isEqualTo(200);
        assertThat(roles(OidcClient.json(switched.body()))).containsExactly("STUDENT");
        assertThat(roles(OidcClient.json(core.get(BASE + "/" + student.id(), "Authorization", bearer).body())))
                .containsExactly("STUDENT");
    }

    @Test
    void theDatabaseRefusesTheCombinationWhoeverWrites() {
        TestAccounts.Created student = accounts.grant("STUDENT", marker() + "@vtc.vn.ua");
        TestAccounts.Created teacher = accounts.teacher();

        assertThatThrownBy(() -> jdbc.sql("INSERT INTO account_role (account_id, role) VALUES (?, 'TEACHER')")
                .param(student.id()).update()).isInstanceOf(DataIntegrityViolationException.class)
                .hasMessageContaining("ck_account_role_combination");
        assertThatThrownBy(() -> jdbc.sql("INSERT INTO account_role (account_id, role) VALUES (?, 'STUDENT')")
                .param(teacher.id()).update()).isInstanceOf(DataIntegrityViolationException.class);
        TestAccounts.Created adminTeacher = accounts.admin();
        jdbc.sql("INSERT INTO account_role (account_id, role) VALUES (?, 'TEACHER')").param(adminTeacher.id()).update();
        assertThatThrownBy(() -> jdbc.sql("UPDATE account_role SET role = 'STUDENT' WHERE account_id = ? AND role = "
                + "'TEACHER'").param(adminTeacher.id()).update()).isInstanceOf(DataIntegrityViolationException.class)
                .hasMessageContaining("ck_account_role_combination");
        // одна роль, замінена іншою, — не комбінація
        jdbc.sql("UPDATE account_role SET role = 'STUDENT' WHERE account_id = ?").param(teacher.id()).update();
        assertThatThrownBy(() -> jdbc.sql("INSERT INTO account_role (account_id, role) VALUES (?, 'PARENT')")
                .param(teacher.id()).update()).isInstanceOf(DataIntegrityViolationException.class);
        // та сама роль ще раз — не порушення (ON CONFLICT у сховищі)
        jdbc.sql("INSERT INTO account_role (account_id, role) VALUES (?, 'STUDENT') ON CONFLICT DO NOTHING")
                .param(student.id()).update();
    }

    @Test
    void aPasswordLinkForAStudentIsRefused() {
        TestAccounts.Created student = accounts.grant("STUDENT", marker() + "@vtc.vn.ua");

        assertProblem(core.json("PUT", BASE + "/" + student.id() + "/password",
                "{\"password\":\"Lviv-Rivne-Kharkiv-2026\"}", "Authorization", bearer), 422, "student-google-only");
        assertThat(count("SELECT count(*) FROM account WHERE id = ? AND password_hash IS NOT NULL", student.id()))
                .isZero();
    }

    @Test
    void listsFilterByARoleHeldAndARoleNotHeld() {
        String marker = marker();
        TestAccounts.Created student = accounts.grant("STUDENT", marker + ".s@vtc.vn.ua");
        TestAccounts.Created teacher = accounts.grant("TEACHER", marker + ".t@vtc.vn.ua");
        TestAccounts.Created admin = accounts.grant("ADMIN", marker + ".a@vtc.vn.ua");

        assertThat(ids(list("q=" + marker + "&excludeRole=STUDENT")))
                .containsExactlyInAnyOrder(teacher.id(), admin.id());
        assertThat(ids(list("q=" + marker + "&role=STUDENT"))).containsExactly(student.id());
        assertThat(ids(list("q=" + marker))).containsExactlyInAnyOrder(student.id(), teacher.id(), admin.id());
        assertThat(ids(list("q=" + marker + "&role=TEACHER&excludeRole=STUDENT"))).containsExactly(teacher.id());
        String all = "ids=" + student.id() + "," + teacher.id() + "," + admin.id();
        assertThat(ids(list(all + "&excludeRole=STUDENT"))).containsExactlyInAnyOrder(teacher.id(), admin.id());
        assertThat(ids(list(all + "&role=STUDENT"))).containsExactly(student.id());
        assertThat(ids(list(all))).hasSize(3);

        assertProblem(core.get(BASE + "?excludeRole=PARENT", "Authorization", bearer), 400, "validation");
        assertProblem(core.get(BASE + "?role=SERVICE", "Authorization", bearer), 400, "validation");
        assertProblem(core.get(BASE + "?ids=" + student.id() + "&role=nobody", "Authorization", bearer), 400,
                "validation");
    }

    @Test
    void aBatchCreatesEachItemOnItsOwnAndARetryChangesNothing() {
        String marker = marker();
        TestAccounts.Created taken = accounts.teacher();
        UUID first = UUID.randomUUID();
        UUID second = UUID.randomUUID();
        UUID clash = UUID.randomUUID();
        UUID mixed = UUID.randomUUID();
        String body = """
                {"accounts":[
                  {"id":"%s","email":"%s.1@vtc.vn.ua","displayName":"Студентка Перша","roles":["STUDENT"]},
                  {"id":"%s","email":"%s.2@vtc.vn.ua","displayName":"Студент Другий","roles":["STUDENT"]},
                  {"id":"%s","email":"%s","displayName":"Зайнята адреса","roles":["STUDENT"]},
                  {"id":"%s","email":"%s.4@vtc.vn.ua","displayName":"Змішані ролі","roles":["STUDENT","TEACHER"]}
                ]}""".formatted(first, marker, second, marker, clash, taken.email(), mixed, marker);

        HttpResponse<String> response = batch(body);
        HttpResponse<String> retry = batch(body);

        assertThat(response.statusCode()).as(response.body()).isEqualTo(200);
        JsonNode results = OidcClient.json(response.body()).path("results");
        assertThat(results.size()).isEqualTo(4);
        assertThat(results.get(0).path("id").asString()).isEqualTo(first.toString());
        assertThat(results.get(0).path("outcome").asString()).isEqualTo("CREATED");
        assertThat(roles(results.get(0).path("account"))).containsExactly("STUDENT");
        assertThat(results.get(0).path("account").path("email").asString()).isEqualTo(marker + ".1@vtc.vn.ua");
        assertThat(results.get(1).path("outcome").asString()).isEqualTo("CREATED");
        assertRefusal(results.get(2), 409, "email-taken");
        assertRefusal(results.get(3), 409, "role-combination-forbidden");

        JsonNode again = OidcClient.json(retry.body()).path("results");
        assertThat(again.get(0).path("outcome").asString()).isEqualTo("EXISTING");
        assertThat(again.get(0).path("account").path("id").asString()).isEqualTo(first.toString());
        assertThat(again.get(1).path("outcome").asString()).isEqualTo("EXISTING");
        assertRefusal(again.get(2), 409, "email-taken");
        assertThat(count("SELECT count(*) FROM account WHERE email LIKE ?", marker + ".%")).isEqualTo(2);
        assertThat(jdbc.sql("SELECT created_by FROM account WHERE id = ?").param(first).query(String.class).single())
                .isEqualTo("admin");
    }

    @Test
    void aMalformedBatchIsRefusedAsAWhole() {
        UUID repeated = UUID.randomUUID();
        String item = "{\"id\":\"%s\",\"email\":\"%s@vtc.vn.ua\",\"displayName\":\"С\",\"roles\":[\"STUDENT\"]}";
        String tooMany = IntStream.rangeClosed(0, InternalAccountsController.MAX_BATCH)
                .mapToObj(i -> item.formatted(UUID.randomUUID(), marker() + "." + i))
                .reduce((a, b) -> a + "," + b).orElseThrow();
        String marker = marker();

        assertProblem(batch("{\"accounts\":[]}"), 400, "validation");
        assertProblem(batch("{}"), 400, "validation");
        assertProblem(batch("{\"accounts\":[" + tooMany + "]}"), 400, "validation");
        assertProblem(batch("{\"accounts\":[{\"email\":\"%s@vtc.vn.ua\",\"displayName\":\"Без id\",\"roles\":[\"STUDENT\"]}]}"
                .formatted(marker)), 400, "validation");
        assertProblem(batch("{\"accounts\":[" + item.formatted(repeated, marker + ".1") + ","
                + item.formatted(repeated, marker + ".2") + "]}"), 400, "validation");
        assertThat(count("SELECT count(*) FROM account WHERE id = ?", repeated)).isZero();
    }

    @Test
    void theBatchHasTheSameCallerRuleAsTheRestOfTheApi() {
        String body = "{\"accounts\":[{\"id\":\"%s\",\"email\":\"%s@vtc.vn.ua\",\"displayName\":\"С\",\"roles\":[\"STUDENT\"]}]}"
                .formatted(UUID.randomUUID(), marker());
        String notification = OidcClient.serviceToken(core, "rozklad-notification",
                AuthIntegrationTest.NOTIFICATION_SECRET, null);

        assertThat(core.json("POST", BASE + "/batch", body).statusCode()).isEqualTo(401);
        assertThat(core.json("POST", BASE + "/batch", body, "Authorization", "Bearer " + notification).statusCode())
                .isEqualTo(403);
    }

    /** A demo-seeded student (password set straight in the repository) signs in like anyone else. */
    @Test
    void aStudentTokenCarriesTheStudentRoleAndTheOwnPasswordApiRefusesIt() {
        TestAccounts.Created student = accounts.create("STUDENT");

        OidcClient.Tokens tokens = OidcClient.signIn(browsers.open(), student.username(), TestAccounts.PASSWORD);
        HttpResponse<String> own = browsers.open().get("/auth/api/account/password", "Authorization",
                "Bearer " + tokens.accessToken());

        assertThat(tokens.accessClaims().path("sub").asString()).isEqualTo(student.id().toString());
        assertThat(roles(tokens.accessClaims())).containsExactly("STUDENT");
        assertProblem(own, 403, "student-google-only");
        assertThat(OidcClient.json(own.body()).path("detail").asString()).contains("Google");
    }

    private HttpResponse<String> put(UUID id, String body) {
        return core.json("PUT", BASE + "/" + id, body, "Authorization", bearer, "X-Actor", "admin");
    }

    private HttpResponse<String> patch(UUID id, String body) {
        return core.json("PATCH", BASE + "/" + id, body, "Authorization", bearer, "X-Actor", "admin");
    }

    private HttpResponse<String> batch(String body) {
        return core.json("POST", BASE + "/batch", body, "Authorization", bearer, "X-Actor", "admin");
    }

    private JsonNode list(String query) {
        HttpResponse<String> response = core.get(BASE + "?" + query, "Authorization", bearer);
        assertThat(response.statusCode()).as(response.body()).isEqualTo(200);
        return OidcClient.json(response.body());
    }

    private long count(String sql, Object param) {
        return jdbc.sql(sql).param(param).query(Long.class).single();
    }

    private static String student(String email, String password) {
        return """
                {"email":"%s","displayName":"Студентка Тестова","roles":["STUDENT"]%s}"""
                .formatted(email, password == null ? "" : ",\"password\":\"" + password + "\"");
    }

    private static List<String> roles(JsonNode account) {
        return account.path("roles").valueStream().map(JsonNode::asString).toList();
    }

    private static List<UUID> ids(JsonNode accounts) {
        List<UUID> ids = new ArrayList<>();
        accounts.valueStream().forEach(account -> ids.add(UUID.fromString(account.path("id").asString())));
        return ids;
    }

    private static void assertProblem(HttpResponse<String> response, int status, String code) {
        assertThat(response.statusCode()).as(response.body()).isEqualTo(status);
        assertThat(response.headers().firstValue("Content-Type")).hasValueSatisfying(
                value -> assertThat(value).startsWith("application/problem+json"));
        JsonNode problem = OidcClient.json(response.body());
        assertThat(problem.path("type").asString()).isEqualTo("urn:rozklad:auth:" + code);
        assertThat(problem.path("code").asString()).isEqualTo(code);
    }

    private static void assertRefusal(JsonNode result, int status, String code) {
        assertThat(result.path("outcome").asString()).isEqualTo("REFUSED");
        assertThat(result.path("account").isNull()).isTrue();
        assertThat(result.path("problem").path("status").asInt()).isEqualTo(status);
        assertThat(result.path("problem").path("type").asString()).isEqualTo("urn:rozklad:auth:" + code);
        assertThat(result.path("problem").path("code").asString()).isEqualTo(code);
    }

    private static String marker() {
        return "st" + Long.toString(System.nanoTime(), 36);
    }
}
