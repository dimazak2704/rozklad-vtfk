package ua.vtc.rozklad.core.contingent.internal.account;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import jakarta.persistence.EntityManagerFactory;
import java.time.Clock;
import java.time.Duration;
import java.time.LocalDate;
import java.util.Map;
import java.util.UUID;
import java.util.function.Supplier;
import org.hibernate.SessionFactory;
import org.hibernate.stat.Statistics;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.ErrorResponseException;
import org.springframework.web.context.WebApplicationContext;
import ua.vtc.rozklad.core.catalog.ApiTestSupport;
import ua.vtc.rozklad.core.contingent.StudentAccountFixture;
import ua.vtc.rozklad.core.contingent.internal.account.AccountLifecycleJob.Result;
import ua.vtc.rozklad.core.contingent.internal.account.StudentAccountDtos.AccountAction;
import ua.vtc.rozklad.core.contingent.internal.account.StudentAccountDtos.GroupAccountsDto;
import ua.vtc.rozklad.core.contingent.internal.account.StudentAccountDtos.NotifyStudentDto;
import ua.vtc.rozklad.core.contingent.internal.account.StudentAccountDtos.StudentAccountDto;
import ua.vtc.rozklad.core.contingent.internal.account.StudentAccountDtos.StudentAccountRowDto;
import ua.vtc.rozklad.core.identity.AccountProvisioning.AccountState;
import ua.vtc.rozklad.core.shared.error.BusinessRuleException;
import ua.vtc.rozklad.core.shared.error.NotFoundException;
import ua.vtc.rozklad.core.support.CoreIntegrationTest;
import ua.vtc.rozklad.core.support.TestClock;

/**
 * Student accounts (S-01) against PostgreSQL with an in-memory {@code auth}: the group grant (dry run within its
 * statement budget, idempotent rerun, staff e-mail, adoption of an existing student account, e-mail of someone else),
 * one student's grant and switch-off, the lifecycle of DEC-20, the notify lookup and the 503 path. Names are
 * generated; the clock stands at 2026-11-20.
 */
@CoreIntegrationTest
class StudentAccountServiceIT {

    /** A group grant (ROADMAP 1-3a: at most 6 statements for 35 students), dry run or real. */
    private static final int GRANT_BUDGET = 6;
    private static final int GROUP_SIZE = 35;

    @Autowired
    private WebApplicationContext context;

    @Autowired
    private JdbcTemplate jdbc;

    @Autowired
    private TestClock clock;

    @Autowired
    private PlatformTransactionManager transactions;

    @Autowired
    private StudentAccountStore store;

    @Autowired
    private NotifyStudentService notify;

    @Autowired
    private EntityManagerFactory entityManagerFactory;

    private final InMemoryAccountProvisioning auth = new InMemoryAccountProvisioning();
    private StudentAccountService service;
    private AccountLifecycleJob lifecycle;
    private StudentAccountFixture data;

    @BeforeEach
    void setUp() throws Exception {
        data = StudentAccountFixture.create(ApiTestSupport.mockMvc(context), jdbc, clock);
        service = new StudentAccountService(store, auth, transactions, (Clock) clock);
        lifecycle = new AccountLifecycleJob(store, auth, transactions, (Clock) clock, Duration.ofDays(30));
        jdbc.update("UPDATE student SET email = 'zrazkova.nina@student.test' WHERE id = ?", data.student);
    }

    @AfterEach
    void cleanUp() {
        StudentAccountFixture.cleanUp(jdbc, clock);
    }

    @Test
    void aDryRunPlansTheWholeGroupWithinTheBudgetAndChangesNothing() {
        for (int i = 1; i < GROUP_SIZE; i++) {
            student("Тестовий" + i, "Студент", "student" + i + "@student.test", "2026-09-01", null);
        }

        GroupAccountsDto plan = measured(() -> service.grantGroup(data.group, true, "admin"));

        assertThat(plan.dryRun()).isTrue();
        assertThat(plan.groupCode()).isEqualTo("4КІ1");
        assertThat(plan.students()).hasSize(GROUP_SIZE);
        assertThat(plan.counts().get(AccountAction.CREATE)).isEqualTo(GROUP_SIZE);
        assertThat(plan.counts().get(AccountAction.STAFF_EMAIL)).isZero();
        assertThat(plan.students()).allSatisfy(row -> {
            assertThat(row.accountId()).isNull();
            assertThat(row.accountState()).isEqualTo(AccountState.NONE);
        });
        assertThat(auth.size()).isZero();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM student WHERE account_id IS NOT NULL", Long.class))
                .isZero();
    }

    @Test
    void aRealGrantOfTheWholeGroupLinksEveryoneWithinTheBudget() {
        for (int i = 1; i < GROUP_SIZE; i++) {
            student("Тестовий" + i, "Студент", "student" + i + "@student.test", "2026-09-01", null);
        }

        GroupAccountsDto result = measured(() -> service.grantGroup(data.group, false, "admin"));

        assertThat(result.dryRun()).isFalse();
        assertThat(result.counts().get(AccountAction.CREATE)).isEqualTo(GROUP_SIZE);
        assertThat(auth.created).isEqualTo(GROUP_SIZE);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM student WHERE account_id IS NOT NULL", Long.class))
                .isEqualTo(GROUP_SIZE);
        assertThat(result.students()).allSatisfy(row -> {
            assertThat(row.accountId()).isEqualTo(StudentAccountService.accountIdOf(row.studentId()));
            assertThat(row.accountState()).isEqualTo(AccountState.GRANTED);
        });
    }

    @Test
    void aGrantCreatesOnceAndARerunIsIdempotent() {
        UUID second = student("Пробний", "Олег", "probnyi.oleh@student.test", "2026-09-01", null);
        long version = versionOf(data.student);

        GroupAccountsDto first = service.grantGroup(data.group, false, "admin");

        assertThat(first.counts().get(AccountAction.CREATE)).isEqualTo(2);
        assertThat(auth.created).isEqualTo(2);
        UUID account = accountOf(data.student);
        assertThat(account).isEqualTo(StudentAccountService.accountIdOf(data.student));
        assertThat(row(first, data.student).accountState()).isEqualTo(AccountState.GRANTED);
        assertThat(versionOf(data.student)).isEqualTo(version + 1);
        auth.signIn(accountOf(second));

        GroupAccountsDto again = service.grantGroup(data.group, false, "admin");

        assertThat(again.counts().get(AccountAction.KEEP)).isEqualTo(2);
        assertThat(auth.created).isEqualTo(2);
        assertThat(accountOf(data.student)).isEqualTo(account);
        assertThat(versionOf(data.student)).isEqualTo(version + 1);
        assertThat(row(again, second).accountState()).isEqualTo(AccountState.SIGNED_IN);
    }

    @Test
    void aLinkMadeMeanwhileByAnotherAdminIsKept() {
        UUID other = student("Пробний", "Олег", "probnyi.oleh@student.test", "2026-09-01", null);
        UUID theirs = auth.put("other.address@student.test", "STUDENT");
        // поки ядро чекає на auth, інший адміністратор прив'язує студентці інший обліковий запис
        auth.meanwhile = () -> jdbc.update("UPDATE student SET account_id = ? WHERE id = ?", theirs, data.student);

        GroupAccountsDto result = service.grantGroup(data.group, false, "admin");

        assertThat(row(result, data.student).action()).isEqualTo(AccountAction.KEEP);
        assertThat(row(result, data.student).accountId()).isEqualTo(theirs);
        assertThat(accountOf(data.student)).isEqualTo(theirs);
        assertThat(row(result, other).action()).isEqualTo(AccountAction.CREATE);
        assertThat(accountOf(other)).isEqualTo(StudentAccountService.accountIdOf(other));
    }

    @Test
    void anAccountTakenMeanwhileByAnotherStudentRollsTheWholeLinkBack() {
        UUID other = student("Пробний", "Олег", "probnyi.oleh@student.test", "2026-09-01", null);
        UUID owner = outsider();
        // паралельна дія прив'язала створюваний обліковий запис до іншого студента
        auth.meanwhile = () -> jdbc.update("UPDATE student SET account_id = ? WHERE id = ?",
                StudentAccountService.accountIdOf(data.student), owner);

        assertConflict(() -> service.grantGroup(data.group, false, "admin"),
                StudentAccountService.ACCOUNT_LINKED_ELSEWHERE);
        assertThat(accountOf(data.student)).isNull();
        assertThat(accountOf(other)).isNull();

        // повтор: облікові записи вже є в auth, тож їх прив'язують, а не створюють удруге
        auth.meanwhile = () -> { };
        jdbc.update("UPDATE student SET account_id = NULL WHERE id = ?", owner);
        GroupAccountsDto retry = service.grantGroup(data.group, false, "admin");
        assertThat(retry.counts().get(AccountAction.LINK)).isEqualTo(2);
        assertThat(auth.created).isEqualTo(2);
        assertThat(accountOf(other)).isEqualTo(StudentAccountService.accountIdOf(other));
    }

    @Test
    void aStaffEmailIsNeverGivenToAStudent() {
        UUID teacher = auth.put("Zrazkova.Nina@student.test", "TEACHER");
        UUID other = student("Пробний", "Олег", "probnyi.oleh@student.test", "2026-09-01", null);

        GroupAccountsDto result = service.grantGroup(data.group, false, "admin");

        // конфлікт одного студента не зупиняє решту групи
        assertThat(row(result, data.student).action()).isEqualTo(AccountAction.STAFF_EMAIL);
        assertThat(row(result, other).action()).isEqualTo(AccountAction.CREATE);
        assertThat(accountOf(data.student)).isNull();
        assertConflict(() -> service.grant(data.student, "admin"), StudentAccountService.ACCOUNT_IS_STAFF);
        assertThat(accountOf(data.student)).isNull();
        assertThat(auth.state(teacher)).isEqualTo(AccountState.GRANTED);
    }

    @Test
    void anExistingStudentAccountIsLinkedNotDuplicated() {
        UUID existing = auth.put("zrazkova.nina@student.test", "STUDENT");
        long version = versionOf(data.student);

        StudentAccountDto granted = service.grant(data.student, "admin");

        assertThat(granted.action()).isEqualTo(AccountAction.LINK);
        assertThat(granted.accountId()).isEqualTo(existing);
        assertThat(granted.version()).isEqualTo(version + 1);
        assertThat(accountOf(data.student)).isEqualTo(existing);
        assertThat(auth.created).isZero();
    }

    @Test
    void anEmailOfAnotherStudentOrANonStudentAccountIsRefused() {
        UUID taken = auth.put("zrazkova.nina@student.test", "STUDENT");
        UUID owner = outsider();
        jdbc.update("UPDATE student SET account_id = ? WHERE id = ?", taken, owner);

        assertConflict(() -> service.grant(data.student, "admin"), StudentAccountService.EMAIL_IN_USE);
        GroupAccountsDto plan = service.grantGroup(data.group, true, "admin");
        assertThat(row(plan, data.student).action()).isEqualTo(AccountAction.EMAIL_IN_USE);

        jdbc.update("UPDATE student SET account_id = NULL WHERE id = ?", owner);
        auth.forget(taken);
        auth.put("zrazkova.nina@student.test");
        assertConflict(() -> service.grant(data.student, "admin"), StudentAccountService.EMAIL_IN_USE);
        assertThat(accountOf(data.student)).isNull();
    }

    @Test
    void withoutAnEmailOrOutsideTheStudiesThereIsNoGrant() {
        jdbc.update("UPDATE student SET email = NULL WHERE id = ?", data.student);
        assertThatThrownBy(() -> service.grant(data.student, "admin"))
                .isInstanceOfSatisfying(BusinessRuleException.class,
                        e -> assertThat(e.getCode()).isEqualTo(StudentAccountService.STUDENT_EMAIL_REQUIRED));
        assertThat(row(service.grantGroup(data.group, false, "admin"), data.student).action())
                .isEqualTo(AccountAction.NO_EMAIL);

        UUID expelled = student("Колишня", "Ліна", "kolyshnia@student.test", "2025-09-01", "2026-06-30");
        assertThatThrownBy(() -> service.grant(expelled, "admin"))
                .isInstanceOfSatisfying(BusinessRuleException.class,
                        e -> assertThat(e.getCode()).isEqualTo(StudentAccountService.STUDENT_NOT_STUDYING));
        assertThatThrownBy(() -> service.grant(UUID.randomUUID(), "admin")).isInstanceOf(NotFoundException.class);
        assertThatThrownBy(() -> service.grantGroup(UUID.randomUUID(), true, "admin"))
                .isInstanceOf(NotFoundException.class);
        assertThat(auth.size()).isZero();
    }

    @Test
    void anAdminSwitchOffSticksUntilTheAdminGrantsAgain() {
        service.grant(data.student, "admin");
        UUID account = accountOf(data.student);

        StudentAccountDto revoked = service.revoke(data.student, "admin");

        assertThat(revoked.accountState()).isEqualTo(AccountState.DISABLED);
        assertThat(revoked.action()).isEqualTo(AccountAction.DISABLE);
        assertThat(disabledBy(data.student)).isEqualTo("ADMIN");
        assertThat(accountOf(data.student)).isEqualTo(account);
        // повторне вимкнення нічого не ламає
        assertThat(service.revoke(data.student, "admin").accountState()).isEqualTo(AccountState.DISABLED);

        GroupAccountsDto group = service.grantGroup(data.group, false, "admin");
        assertThat(row(group, data.student).action()).isEqualTo(AccountAction.KEEP_DISABLED);
        assertThat(lifecycle.run()).isEqualTo(new Result(0, 0, 0));
        assertThat(auth.state(account)).isEqualTo(AccountState.DISABLED);

        StudentAccountDto again = service.grant(data.student, "admin");

        assertThat(again.action()).isEqualTo(AccountAction.ENABLE);
        assertThat(again.accountState()).isEqualTo(AccountState.GRANTED);
        assertThat(disabledBy(data.student)).isNull();
        assertThat(auth.created).isEqualTo(1);
    }

    @Test
    void revokingAStudentWithoutAnAccountIsANoOp() {
        StudentAccountDto result = service.revoke(data.student, "admin");

        assertThat(result.accountState()).isEqualTo(AccountState.NONE);
        assertThat(result.accountId()).isNull();
        assertThat(auth.calls).isZero();
    }

    @Test
    void aLostAccountIsCreatedAgainWithTheSameId() {
        service.grant(data.student, "admin");
        UUID account = accountOf(data.student);
        auth.forget(account);

        GroupAccountsDto result = service.grantGroup(data.group, false, "admin");

        assertThat(row(result, data.student).action()).isEqualTo(AccountAction.CREATE);
        assertThat(auth.exists(account)).isTrue();
        assertThat(accountOf(data.student)).isEqualTo(account);
    }

    @Test
    void theLifecycleSwitchesOffAfterTheGraceAndOnAgainOnReturn() {
        service.grant(data.student, "admin");
        UUID account = accountOf(data.student);
        // відрахована 2026-10-31: 20 днів тому — ще в пільговому періоді
        jdbc.update("UPDATE student_membership SET valid_to = DATE '2026-10-31', end_reason = 'EXPEL' "
                + "WHERE student_id = ?", data.student);

        assertThat(lifecycle.run()).isEqualTo(new Result(0, 0, 0));
        assertThat(auth.state(account)).isEqualTo(AccountState.GRANTED);

        clock.stopAt(StudentAccountFixture.NOW.plus(Duration.ofDays(15)));
        assertThat(lifecycle.run()).isEqualTo(new Result(1, 0, 0));
        assertThat(auth.state(account)).isEqualTo(AccountState.DISABLED);
        assertThat(disabledBy(data.student)).isEqualTo("LIFECYCLE");
        assertThat(lifecycle.run()).isEqualTo(new Result(0, 0, 0));
        assertThat(notify.byAccount(account).accountActive()).isFalse();

        // поновлення: новий період навчання з сьогодні
        jdbc.update("""
                INSERT INTO student_membership (id, student_id, group_id, valid_from, reason, created_at, updated_at)
                VALUES (?, ?, ?, DATE '2026-12-05', 'RETURN', now(), now())
                """, UUID.randomUUID(), data.student, data.group);
        assertThat(lifecycle.run()).isEqualTo(new Result(0, 1, 0));
        assertThat(auth.state(account)).isEqualTo(AccountState.GRANTED);
        assertThat(disabledBy(data.student)).isNull();
    }

    @Test
    void aFailedLifecycleCallIsRepeatedOnTheNextRun() {
        service.grant(data.student, "admin");
        UUID account = accountOf(data.student);
        jdbc.update("UPDATE student_membership SET valid_to = DATE '2026-09-30', end_reason = 'LEAVE' "
                + "WHERE student_id = ?", data.student);
        // позначку записано, а auth не відповів
        jdbc.update("UPDATE student SET account_disabled_by = 'LIFECYCLE', account_disabled_at = now() WHERE id = ?",
                data.student);

        assertThat(lifecycle.run()).isEqualTo(new Result(1, 0, 0));
        assertThat(auth.state(account)).isEqualTo(AccountState.DISABLED);

        auth.unavailable = true;
        assertThatThrownBy(() -> lifecycle.run()).isInstanceOf(ErrorResponseException.class);
        lifecycle.nightly();
    }

    @Test
    void withoutAuthNothingIsLinked() {
        auth.unavailable = true;

        assertThatThrownBy(() -> service.grantGroup(data.group, false, "admin"))
                .isInstanceOfSatisfying(ErrorResponseException.class,
                        e -> assertThat(e.getStatusCode()).isEqualTo(HttpStatus.SERVICE_UNAVAILABLE));
        assertThat(accountOf(data.student)).isNull();
    }

    @Test
    void anAccountLinkedToAnotherStudentFailsTheLinkAsAConflictOfData() {
        UUID account = UUID.randomUUID();
        UUID owner = outsider();
        jdbc.update("UPDATE student SET account_id = ? WHERE id = ?", account, owner);

        assertThatThrownBy(() -> new TransactionTemplate(transactions).executeWithoutResult(
                status -> store.link(Map.of(data.student, account), clock.instant())))
                .isInstanceOf(DataIntegrityViolationException.class);
        assertThat(accountOf(data.student)).isNull();
    }

    @Test
    void notificationFindsTheStudentBehindTheAccount() {
        service.grant(data.student, "admin");
        UUID account = accountOf(data.student);

        NotifyStudentDto found = notify.byAccount(account);

        assertThat(found).isEqualTo(new NotifyStudentDto(data.student, account, "Ніна", data.group, "4КІ1", true,
                true));
        assertThatThrownBy(() -> notify.byAccount(UUID.randomUUID())).isInstanceOf(NotFoundException.class);

        jdbc.update("UPDATE student_membership SET valid_to = DATE '2026-11-01', end_reason = 'EXPEL' "
                + "WHERE student_id = ?", data.student);
        NotifyStudentDto expelled = notify.byAccount(account);
        assertThat(expelled.enrolled()).isFalse();
        assertThat(expelled.groupId()).isNull();
        assertThat(expelled.groupCode()).isNull();
    }

    /** Runs the action and asserts it stays within {@link #GRANT_BUDGET} prepared statements. */
    private <T> T measured(Supplier<T> action) {
        Statistics statistics = entityManagerFactory.unwrap(SessionFactory.class).getStatistics();
        boolean enabled = statistics.isStatisticsEnabled();
        statistics.setStatisticsEnabled(true);
        statistics.clear();
        try {
            T result = action.get();
            assertThat(statistics.getPrepareStatementCount()).isLessThanOrEqualTo(GRANT_BUDGET);
            return result;
        } finally {
            statistics.setStatisticsEnabled(enabled);
        }
    }

    private UUID student(String lastName, String firstName, String email, String from, String to) {
        UUID id = UUID.randomUUID();
        jdbc.update("""
                INSERT INTO student (id, last_name, first_name, email, created_at, updated_at)
                VALUES (?, ?, ?, ?, now(), now())
                """, id, lastName, firstName, email);
        jdbc.update("""
                INSERT INTO student_membership (id, student_id, group_id, valid_from, valid_to, reason, end_reason,
                                                created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, 'ENROLL', ?, now(), now())
                """, UUID.randomUUID(), id, data.group, LocalDate.parse(from), to == null ? null : LocalDate.parse(to),
                to == null ? null : "EXPEL");
        return id;
    }

    private UUID accountOf(UUID student) {
        return jdbc.queryForObject("SELECT account_id FROM student WHERE id = ?", UUID.class, student);
    }

    private long versionOf(UUID student) {
        return jdbc.queryForObject("SELECT version FROM student WHERE id = ?", Long.class, student);
    }

    private String disabledBy(UUID student) {
        return jdbc.queryForObject("SELECT account_disabled_by FROM student WHERE id = ?", String.class, student);
    }

    private static StudentAccountRowDto row(GroupAccountsDto result, UUID student) {
        return result.students().stream().filter(r -> r.studentId().equals(student)).findFirst().orElseThrow();
    }

    private static void assertConflict(Supplier<?> action, String code) {
        assertThatThrownBy(action::get).isInstanceOfSatisfying(ErrorResponseException.class, e -> {
            assertThat(e.getStatusCode()).isEqualTo(HttpStatus.CONFLICT);
            assertThat(e.getBody().getProperties()).containsEntry("code", code);
        });
    }

    /** A student without a group (generated name). */
    private UUID outsider() {
        UUID id = UUID.randomUUID();
        jdbc.update("""
                INSERT INTO student (id, last_name, first_name, created_at, updated_at)
                VALUES (?, 'Прикладна', 'Олена', now(), now())
                """, id);
        return id;
    }
}
