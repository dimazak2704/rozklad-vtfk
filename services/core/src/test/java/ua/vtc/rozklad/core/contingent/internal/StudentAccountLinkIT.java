package ua.vtc.rozklad.core.contingent.internal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.time.Clock;
import java.util.HashMap;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.function.Supplier;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.orm.ObjectOptimisticLockingFailureException;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.ErrorResponseException;
import org.springframework.web.context.WebApplicationContext;
import ua.vtc.rozklad.core.catalog.ApiTestSupport;
import ua.vtc.rozklad.core.contingent.StudentAccountFixture;
import ua.vtc.rozklad.core.contingent.StudentRepository;
import ua.vtc.rozklad.core.contingent.internal.StudentDtos.AccountLinkRequest;
import ua.vtc.rozklad.core.contingent.internal.StudentDtos.StudentDetailDto;
import ua.vtc.rozklad.core.identity.AccountDirectory;
import ua.vtc.rozklad.core.identity.AccountDirectory.AccountSummary;
import ua.vtc.rozklad.core.shared.error.BusinessRuleException;
import ua.vtc.rozklad.core.shared.error.FieldValidationException;
import ua.vtc.rozklad.core.shared.error.NotFoundException;
import ua.vtc.rozklad.core.support.CoreIntegrationTest;
import ua.vtc.rozklad.core.support.TestClock;

/**
 * Linking a student to an existing account ({@code PUT /api/admin/students/{id}/account}) against PostgreSQL with an
 * in-memory account directory: the happy path and every refusal (staff, no STUDENT role, unknown account, linked
 * elsewhere, stale version, unknown student).
 */
@CoreIntegrationTest
class StudentAccountLinkIT {

    @Autowired
    private WebApplicationContext context;

    @Autowired
    private JdbcTemplate jdbc;

    @Autowired
    private TestClock clock;

    @Autowired
    private TransactionTemplate transaction;

    @Autowired
    private StudentRepository students;

    @Autowired
    private StudentViews views;

    private final Map<UUID, AccountSummary> accounts = new HashMap<>();
    private StudentAccountLinkService links;
    private StudentAccountFixture data;

    @BeforeEach
    void setUp() throws Exception {
        data = StudentAccountFixture.create(ApiTestSupport.mockMvc(context), jdbc, clock);
        AccountDirectory directory = id -> Optional.ofNullable(accounts.get(id));
        links = new StudentAccountLinkService(students, views, directory, (Clock) clock);
    }

    @AfterEach
    void cleanUp() {
        StudentAccountFixture.cleanUp(jdbc, clock);
    }

    @Test
    void aStudentAccountIsLinkedAndTheVersionMoves() {
        UUID account = account("STUDENT");

        StudentDetailDto linked = inTransaction(() -> links.link(data.student, request(account, 0L), "admin"));

        assertThat(linked.student().accountId()).isEqualTo(account);
        assertThat(linked.student().version()).isEqualTo(1L);
        assertThat(accountIdOf(data.student)).isEqualTo(account);
        // повтор з тим самим обліковим записом нічого не змінює
        StudentDetailDto again = inTransaction(() -> links.link(data.student, request(account, 1L), "admin"));
        assertThat(again.student().version()).isEqualTo(1L);
    }

    @Test
    void aStaffAccountIs409EvenWithTheStudentRole() {
        UUID teacher = account("TEACHER");
        UUID mixed = account("ADMIN", "STUDENT");

        assertConflict(() -> links.link(data.student, request(teacher, 0L), "admin"),
                StudentAccountLinkService.ACCOUNT_IS_STAFF);
        assertConflict(() -> links.link(data.student, request(mixed, 0L), "admin"),
                StudentAccountLinkService.ACCOUNT_IS_STAFF);
        assertThat(accountIdOf(data.student)).isNull();
    }

    @Test
    void anAccountLinkedToAnotherStudentIs409() throws Exception {
        UUID account = account("STUDENT");
        UUID other = data.anotherStudent("Прикладна", "Олена");
        inTransaction(() -> links.link(other, request(account, 0L), "admin"));

        assertConflict(() -> links.link(data.student, request(account, 0L), "admin"),
                StudentAccountLinkService.ACCOUNT_LINKED_ELSEWHERE);
        assertThat(accountIdOf(data.student)).isNull();
        assertThat(accountIdOf(other)).isEqualTo(account);
    }

    @Test
    void anAccountWithoutTheStudentRoleIs422AndAnUnknownOneIs400() {
        UUID roleless = account();

        assertThatThrownBy(() -> inTransaction(() -> links.link(data.student, request(roleless, 0L), "admin")))
                .isInstanceOfSatisfying(BusinessRuleException.class, rule ->
                        assertThat(rule.getCode()).isEqualTo(StudentAccountLinkService.ACCOUNT_NOT_STUDENT));
        assertThatThrownBy(() -> inTransaction(() -> links.link(data.student, request(UUID.randomUUID(), 0L),
                "admin"))).isInstanceOf(FieldValidationException.class);
    }

    @Test
    void aStaleVersionAndAnUnknownStudentAreRefused() {
        UUID account = account("STUDENT");

        assertThatThrownBy(() -> inTransaction(() -> links.link(data.student, request(account, 7L), "admin")))
                .isInstanceOf(ObjectOptimisticLockingFailureException.class);
        assertThatThrownBy(() -> inTransaction(() -> links.link(UUID.randomUUID(), request(account, 0L), "admin")))
                .isInstanceOf(NotFoundException.class);
        assertThat(accountIdOf(data.student)).isNull();
    }

    private UUID account(String... roles) {
        UUID id = UUID.randomUUID();
        accounts.put(id, new AccountSummary(id, Set.of(roles), true));
        return id;
    }

    private static AccountLinkRequest request(UUID accountId, Long version) {
        return new AccountLinkRequest(accountId, version);
    }

    private UUID accountIdOf(UUID studentId) {
        return jdbc.queryForObject("SELECT account_id FROM student WHERE id = ?", UUID.class, studentId);
    }

    private void assertConflict(Supplier<StudentDetailDto> call, String code) {
        assertThatThrownBy(() -> inTransaction(call)).isInstanceOfSatisfying(ErrorResponseException.class, problem -> {
            assertThat(problem.getStatusCode()).isEqualTo(HttpStatus.CONFLICT);
            assertThat(problem.getBody().getProperties()).containsEntry("code", code);
        });
    }

    private <T> T inTransaction(Supplier<T> call) {
        return transaction.execute(status -> call.get());
    }
}
