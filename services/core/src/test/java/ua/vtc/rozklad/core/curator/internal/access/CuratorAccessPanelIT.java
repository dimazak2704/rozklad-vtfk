package ua.vtc.rozklad.core.curator.internal.access;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import jakarta.persistence.EntityManager;
import java.security.SecureRandom;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Collection;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.context.WebApplicationContext;
import ua.vtc.rozklad.core.catalog.ApiTestSupport;
import ua.vtc.rozklad.core.contingent.StudentClaims;
import ua.vtc.rozklad.core.curator.CuratorFixture;
import ua.vtc.rozklad.core.curator.internal.access.StudentAccessDtos.AccessStage;
import ua.vtc.rozklad.core.curator.internal.access.StudentAccessDtos.ClaimState;
import ua.vtc.rozklad.core.curator.internal.access.StudentAccessDtos.GroupAccessDto;
import ua.vtc.rozklad.core.curator.internal.access.StudentAccessDtos.StudentAccessDto;
import ua.vtc.rozklad.core.curator.internal.access.StudentAccessDtos.TelegramState;
import ua.vtc.rozklad.core.identity.AccountProvisioning;
import ua.vtc.rozklad.core.shared.FeatureProperties;
import ua.vtc.rozklad.core.shared.error.NotFoundException;
import ua.vtc.rozklad.core.shared.security.CurrentUser;
import ua.vtc.rozklad.core.support.CoreIntegrationTest;
import ua.vtc.rozklad.core.support.StatementCounter;
import ua.vtc.rozklad.core.support.TestClock;
import ua.vtc.rozklad.core.support.TestJwts;

/**
 * The access panel against PostgreSQL with auth, notification and the claim facade replaced by fakes: the roster of
 * today (a student who left is gone), linked accounts, e-mail presence, the latest claim code (the open one wins
 * over a newer revoked one), the curator scope (another curator's group and student are 404, the admin opens any)
 * and the read budget of two statements.
 */
@CoreIntegrationTest
class CuratorAccessPanelIT {

    private static final int BUDGET = 2;
    private static final CurrentUser CURATOR = new CurrentUser(TestJwts.KRENTSIN_ID, "krentsin", Set.of("TEACHER"));
    private static final CurrentUser OTHER_CURATOR = new CurrentUser(TestJwts.NEPYIVODA_ID, "nepyivoda",
            Set.of("TEACHER"));
    private static final CurrentUser ADMIN = new CurrentUser(UUID.randomUUID(), "admin", Set.of("ADMIN"));
    private static final SecureRandom RANDOM = new SecureRandom();

    @Autowired
    private WebApplicationContext context;

    @Autowired
    private TransactionTemplate transaction;

    @Autowired
    private PlatformTransactionManager transactions;

    @Autowired
    private EntityManager entityManager;

    @Autowired
    private JdbcTemplate jdbc;

    @Autowired
    private TestClock clock;

    @Autowired
    private AccessRoster roster;

    private final FakeAccounts accounts = new FakeAccounts();
    private final List<UUID> issuedFor = new ArrayList<>();
    private CuratorFixture fixture;
    private StudentAccessService service;
    private List<UUID> students;

    @BeforeEach
    void setUp() {
        clock.stopAt(CuratorFixture.NOW);
        fixture = new CuratorFixture(transaction, entityManager, jdbc).create();
        students = fixture.students(fixture.group, 4);
        fixture.students(fixture.otherGroup, 1);
        StudentClaims claims = new StudentClaims() {
            @Override
            public IssuedClaim issue(UUID studentId, String actor) {
                issuedFor.add(studentId);
                return new IssuedClaim(UUID.randomUUID(), studentId, "7KD2MQX4PA", "Студент", "4КІ1",
                        CuratorFixture.NOW.plusSeconds(72 * 3600), 0);
            }

            @Override
            public void revoke(UUID studentId, long version, String actor) {
                throw new UnsupportedOperationException();
            }

            @Override
            public Optional<ClaimView> current(UUID studentId) {
                return Optional.empty();
            }
        };
        TelegramBindings telegram = (groupId, roster) -> Set.of(students.get(0));
        service = new StudentAccessService(roster, accounts, telegram, claims, new FeatureProperties(true),
                transactions, (Clock) clock);
    }

    @AfterEach
    void cleanUp() {
        clock.reset();
        jdbc.execute("TRUNCATE student_claim");
        fixture.cleanUp();
    }

    @Test
    void thePanelReadsTheRosterOfTodayWithAccountsEmailsAndTheLatestCodeInTwoStatements() {
        UUID signedIn = UUID.randomUUID();
        jdbc.update("UPDATE student SET account_id = ?, email = 'signed@college.test' WHERE id = ?", signedIn,
                students.get(0));
        accounts.states.put(signedIn, AccountProvisioning.AccountState.SIGNED_IN);
        Instant now = CuratorFixture.NOW;
        // відкликаний новіший код не ховає чинного старішого
        claim(students.get(1), now.minusSeconds(7200), now.plusSeconds(3600), null);
        claim(students.get(1), now.minusSeconds(60), now.plusSeconds(7200), now.minusSeconds(30));
        claim(students.get(2), now.minusSeconds(80 * 3600), now.minusSeconds(8 * 3600), null);
        fixture.leave(students.get(3), CuratorFixture.TODAY.minusDays(1));

        GroupAccessDto[] panel = new GroupAccessDto[1];
        long statements = StatementCounter.count(() -> panel[0] = service.panel(fixture.group.getId(), CURATOR));

        assertThat(statements).isLessThanOrEqualTo(BUDGET);
        GroupAccessDto dto = panel[0];
        assertThat(dto.group().code()).isEqualTo("4КІ1");
        assertThat(dto.counts().total()).isEqualTo(3);
        assertThat(dto.telegram()).isEqualTo(TelegramState.CHECKED);
        Map<UUID, StudentAccessDto> byId = new HashMap<>();
        dto.students().forEach(row -> byId.put(row.student().id(), row));
        assertThat(byId).doesNotContainKey(students.get(3));
        assertThat(byId.get(students.get(0)).stage()).isEqualTo(AccessStage.CONNECTED);
        assertThat(byId.get(students.get(0)).hasEmail()).isTrue();
        assertThat(byId.get(students.get(0)).telegram()).isTrue();
        assertThat(byId.get(students.get(1)).stage()).isEqualTo(AccessStage.INVITED);
        assertThat(byId.get(students.get(1)).claim().state()).isEqualTo(ClaimState.OPEN);
        assertThat(byId.get(students.get(1)).hasEmail()).isFalse();
        assertThat(byId.get(students.get(2)).stage()).isEqualTo(AccessStage.NO_ACCESS);
        assertThat(byId.get(students.get(2)).claim().state()).isEqualTo(ClaimState.EXPIRED);
        assertThat(accounts.asked).containsExactly(List.of(signedIn));
    }

    @Test
    void anotherCuratorGets404AndTheAdminOpensAnyGroup() {
        assertThatThrownBy(() -> service.panel(fixture.group.getId(), OTHER_CURATOR))
                .isInstanceOf(NotFoundException.class);
        assertThatThrownBy(() -> service.panel(UUID.randomUUID(), CURATOR)).isInstanceOf(NotFoundException.class);
        assertThat(service.panel(fixture.otherGroup.getId(), ADMIN).counts().total()).isEqualTo(1);
        assertThat(accounts.asked).isEmpty();
    }

    @Test
    void theCuratorIssuesCodesOnlyForStudentsOfTheOwnGroupToday() {
        UUID ownStudent = students.get(0);
        UUID foreign = jdbc.queryForObject("SELECT student_id FROM student_membership WHERE group_id = ?", UUID.class,
                fixture.otherGroup.getId());

        service.issueClaim(ownStudent, CURATOR);
        assertThatThrownBy(() -> service.issueClaim(foreign, CURATOR)).isInstanceOf(NotFoundException.class);
        fixture.leave(students.get(1), CuratorFixture.TODAY.minusDays(1));
        assertThatThrownBy(() -> service.issueClaim(students.get(1), CURATOR)).isInstanceOf(NotFoundException.class);
        service.issueClaim(foreign, ADMIN);

        assertThat(issuedFor).containsExactly(ownStudent, foreign);
    }

    @Test
    void overHttpAForeignGroupOrStudentIs404BeforeAnyRemoteCall() throws Exception {
        MockMvc mvc = ApiTestSupport.mockMvc(context);
        mvc.perform(get("/api/me/curator/groups/{id}/students/access", fixture.group.getId())
                        .with(fixture.otherCuratorJwt()))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.type").value("urn:rozklad:problem:not-found"));
        mvc.perform(post("/api/me/curator/students/{id}/claim-code", students.get(0))
                        .with(fixture.otherCuratorJwt()))
                .andExpect(status().isNotFound());
        mvc.perform(post("/api/me/curator/students/{id}/claim-code", students.get(0))
                        .with(fixture.strangerJwt()))
                .andExpect(status().isNotFound());
        assertThat(jdbc.queryForObject("SELECT count(*) FROM student_claim", Long.class)).isZero();
    }

    private void claim(UUID student, Instant created, Instant expires, Instant revoked) {
        byte[] hash = new byte[32];
        RANDOM.nextBytes(hash);
        jdbc.update("""
                INSERT INTO student_claim (id, student_id, code_hash, account_id, expires_at, revoked_at, revoke_reason,
                                           revoked_by, created_by, created_at, updated_at, version)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'admin', ?, ?, 0)""", UUID.randomUUID(), student, hash,
                UUID.randomUUID(), Timestamp.from(expires), revoked == null ? null : Timestamp.from(revoked),
                revoked == null ? null : "REPLACED", revoked == null ? null : "admin", Timestamp.from(created),
                Timestamp.from(created));
    }

    /** Auth's account states; records what it was asked. */
    private static final class FakeAccounts implements AccountProvisioning {

        final Map<UUID, AccountState> states = new HashMap<>();
        final List<List<UUID>> asked = new ArrayList<>();

        @Override
        public Map<UUID, AccountState> states(Collection<UUID> accountIds) {
            asked.add(List.copyOf(accountIds));
            Map<UUID, AccountState> answer = new HashMap<>();
            accountIds.forEach(id -> answer.put(id, states.getOrDefault(id, AccountState.NONE)));
            return answer;
        }

        @Override
        public List<Provisioned> ensureAccounts(List<AccountRequest> batch) {
            throw new UnsupportedOperationException();
        }

        @Override
        public void disable(UUID accountId) {
            throw new UnsupportedOperationException();
        }

        @Override
        public void enable(UUID accountId) {
            throw new UnsupportedOperationException();
        }

        @Override
        public Map<String, ExistingAccount> findByEmails(Collection<String> emails) {
            throw new UnsupportedOperationException();
        }
    }
}
