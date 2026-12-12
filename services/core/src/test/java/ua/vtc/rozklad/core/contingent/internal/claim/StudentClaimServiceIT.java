package ua.vtc.rozklad.core.contingent.internal.claim;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.time.Clock;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.function.Supplier;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.orm.ObjectOptimisticLockingFailureException;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.ErrorResponseException;
import org.springframework.web.context.WebApplicationContext;
import ua.vtc.rozklad.core.catalog.ApiTestSupport;
import ua.vtc.rozklad.core.contingent.StudentAccountFixture;
import ua.vtc.rozklad.core.contingent.StudentClaimRepository;
import ua.vtc.rozklad.core.contingent.StudentClaims.ClaimState;
import ua.vtc.rozklad.core.contingent.StudentClaims.ClaimView;
import ua.vtc.rozklad.core.contingent.StudentClaims.IssuedClaim;
import ua.vtc.rozklad.core.contingent.StudentRepository;
import ua.vtc.rozklad.core.shared.error.BusinessRuleException;
import ua.vtc.rozklad.core.shared.error.NotFoundException;
import ua.vtc.rozklad.core.shared.time.StandClock;
import ua.vtc.rozklad.core.support.CoreIntegrationTest;
import ua.vtc.rozklad.core.support.TestClock;

/**
 * Claim codes against PostgreSQL with an in-memory auth: issue (prepared account, hash only, one open code, the
 * ticket registered), every refusal of auth and its rollback, revoke with optimistic locking, the state with
 * {@code USED} from auth, two admins at once, and that the code never reaches the log.
 */
@CoreIntegrationTest
@ExtendWith(OutputCaptureExtension.class)
class StudentClaimServiceIT {

    @Autowired
    private WebApplicationContext context;

    @Autowired
    private JdbcTemplate jdbc;

    @Autowired
    private JdbcClient jdbcClient;

    @Autowired
    private TestClock clock;

    @Autowired
    private TransactionTemplate transaction;

    @Autowired
    private StudentRepository students;

    @Autowired
    private StudentClaimRepository claims;

    private final FakeTickets tickets = new FakeTickets();
    private StudentClaimService service;
    private StudentAccountFixture data;

    @BeforeEach
    void setUp() throws Exception {
        data = StudentAccountFixture.create(ApiTestSupport.mockMvc(context), jdbc, clock);
        service = new StudentClaimService(students, claims, tickets, jdbcClient,
                new ClaimProperties(Duration.ofHours(72), null), (Clock) clock);
    }

    @AfterEach
    void cleanUp() {
        StudentAccountFixture.cleanUp(jdbc, clock);
    }

    @Test
    void aCodeLinksThePreparedAccountStoresOnlyTheHashAndRegistersTheTicket(CapturedOutput output) {
        IssuedClaim issued = inTransaction(() -> service.issue(data.student, "admin"));

        UUID prepared = StudentClaimService.preparedAccountId(data.student);
        assertThat(issued.code()).matches("[0-9A-HJKMNP-TV-Z]{10}");
        assertThat(issued.groupCode()).isEqualTo("4КІ1");
        assertThat(issued.studentName()).isEqualTo("Зразкова Ніна");
        assertThat(issued.expiresAt()).isEqualTo(StudentAccountFixture.NOW.plus(Duration.ofHours(72)));
        assertThat(accountIdOf(data.student)).isEqualTo(prepared);
        ClaimTicketClient.Ticket ticket = tickets.registered.getFirst();
        assertThat(ticket.id()).isEqualTo(issued.claimId());
        assertThat(ticket.accountId()).isEqualTo(prepared);
        assertThat(ticket.codeHash()).isEqualTo(ClaimCode.hex(ClaimCode.hash(issued.code())));
        assertThat(ticket.studentHint()).isEqualTo("Зразкова Н.");
        assertThat(ticket.groupCode()).isEqualTo("4КІ1");
        assertThat(jdbc.queryForObject("SELECT encode(code_hash, 'hex') FROM student_claim WHERE id = ?",
                String.class, issued.claimId())).isEqualTo(ticket.codeHash());
        assertThat(output.getAll()).doesNotContain(issued.code()).doesNotContain(ClaimCode.formatted(issued.code()));
        assertThat(issued.toString()).doesNotContain(issued.code());
    }

    @Test
    void underTheStandTimeTheCodeExpiresInRealTimeLikeTheTicketInAuth() {
        // the stand shows an earlier day than real time; auth (no stand time) checks the ticket in real time
        Clock stand = StandClock.create(clock, "2026-10-01T10:00", null, false);
        StudentClaimService standService = new StudentClaimService(students, claims, tickets, jdbcClient,
                new ClaimProperties(Duration.ofHours(72), null), stand);

        IssuedClaim issued = inTransaction(() -> standService.issue(data.student, "admin"));

        assertThat(issued.groupCode()).isEqualTo("4КІ1");
        assertThat(issued.expiresAt()).isEqualTo(StudentAccountFixture.NOW.plus(Duration.ofHours(72)));
        assertThat(tickets.registered.getFirst().expiresAt()).isEqualTo(issued.expiresAt());
        assertThat(standService.current(data.student)).get().extracting(ClaimView::state).isEqualTo(ClaimState.OPEN);
    }

    @Test
    void aNewCodeReplacesTheOpenOneAndKeepsTheLinkedAccount() {
        UUID linked = UUID.randomUUID();
        jdbc.update("UPDATE student SET account_id = ? WHERE id = ?", linked, data.student);
        IssuedClaim first = inTransaction(() -> service.issue(data.student, "admin"));

        IssuedClaim second = inTransaction(() -> service.issue(data.student, "admin"));

        assertThat(tickets.registered).extracting(ClaimTicketClient.Ticket::accountId).containsOnly(linked);
        assertThat(jdbc.queryForObject("SELECT revoke_reason FROM student_claim WHERE id = ?", String.class,
                first.claimId())).isEqualTo("REPLACED");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM student_claim WHERE student_id = ? AND revoked_at IS NULL",
                Long.class, data.student)).isOne();
        assertThat(service.current(data.student)).get().extracting(ClaimView::claimId, ClaimView::state)
                .containsExactly(second.claimId(), ClaimState.OPEN);
    }

    @Test
    void aRefusalOfAuthStoresNothingAndLeavesTheStudentUnlinked() {
        tickets.refuseWith = "already-linked";
        assertProblem(() -> service.issue(data.student, "admin"), HttpStatus.CONFLICT, "STUDENT_ALREADY_SIGNED_IN");
        tickets.refuseWith = "account-is-staff";
        assertProblem(() -> service.issue(data.student, "admin"), HttpStatus.CONFLICT, "ACCOUNT_IS_STAFF");
        tickets.refuseWith = "account-disabled";
        assertProblem(() -> service.issue(data.student, "admin"), HttpStatus.CONFLICT, "ACCOUNT_DISABLED");
        tickets.refuseWith = null;
        tickets.unavailable = true;
        assertProblem(() -> service.issue(data.student, "admin"), HttpStatus.SERVICE_UNAVAILABLE,
                "IDENTITY_UNAVAILABLE");

        assertThat(jdbc.queryForObject("SELECT count(*) FROM student_claim", Long.class)).isZero();
        assertThat(accountIdOf(data.student)).isNull();
    }

    @Test
    void aCollidingCodeIsRetriedWithANewOne() {
        tickets.codeTakenTimes = 2;

        IssuedClaim issued = inTransaction(() -> service.issue(data.student, "admin"));

        assertThat(tickets.attempts).isEqualTo(3);
        assertThat(tickets.registered).hasSize(1);
        assertThat(claims.findById(issued.claimId())).isPresent();
    }

    @Test
    void unknownAndNotStudyingStudentsGetNoCode() {
        assertThatThrownBy(() -> inTransaction(() -> service.issue(UUID.randomUUID(), "admin")))
                .isInstanceOf(NotFoundException.class);
        clock.stopAt(java.time.Instant.parse("2026-08-01T08:00:00Z"));

        assertThatThrownBy(() -> inTransaction(() -> service.issue(data.student, "admin")))
                .isInstanceOfSatisfying(BusinessRuleException.class,
                        rule -> assertThat(rule.getCode()).isEqualTo("STUDENT_NOT_STUDYING"));
        assertThat(tickets.registered).isEmpty();
    }

    @Test
    void revokeChecksTheVersionStopsTheTicketAndShowsRevoked() {
        IssuedClaim issued = inTransaction(() -> service.issue(data.student, "admin"));

        assertThatThrownBy(() -> inTransaction(() -> {
            service.revoke(data.student, issued.version() + 1, "admin");
            return null;
        })).isInstanceOf(ObjectOptimisticLockingFailureException.class);
        tickets.unavailable = true;
        assertProblem(() -> {
            service.revoke(data.student, issued.version(), "admin");
            return null;
        }, HttpStatus.SERVICE_UNAVAILABLE, "IDENTITY_UNAVAILABLE");
        assertThat(service.current(data.student)).get().extracting(ClaimView::state).isEqualTo(ClaimState.OPEN);
        tickets.unavailable = false;
        inTransaction(() -> {
            service.revoke(data.student, issued.version(), "admin");
            return null;
        });

        assertThat(tickets.revoked).containsExactly(issued.claimId());
        assertThat(service.current(data.student)).get().extracting(ClaimView::state).isEqualTo(ClaimState.REVOKED);
        assertThatThrownBy(() -> inTransaction(() -> {
            service.revoke(data.student, issued.version(), "admin");
            return null;
        })).isInstanceOf(NotFoundException.class);
    }

    @Test
    void theStateComesFromAuthWhenItCanAndFromCoreOtherwise() {
        assertThat(service.current(data.student)).isEmpty();
        IssuedClaim issued = inTransaction(() -> service.issue(data.student, "admin"));

        tickets.states.put(issued.claimId(), "USED");
        assertThat(service.current(data.student)).get().extracting(ClaimView::state, ClaimView::usageChecked)
                .containsExactly(ClaimState.USED, true);
        tickets.unavailable = true;
        assertThat(service.current(data.student)).get().extracting(ClaimView::state, ClaimView::usageChecked)
                .containsExactly(ClaimState.OPEN, false);
        tickets.unavailable = false;
        tickets.states.remove(issued.claimId());
        clock.stopAt(StudentAccountFixture.NOW.plus(Duration.ofHours(73)));
        assertThat(service.current(data.student)).get().extracting(ClaimView::state).isEqualTo(ClaimState.EXPIRED);
        assertThat(service.status(data.student).groupCode()).isEqualTo("4КІ1");
    }

    @Test
    void twoAdminsAtOnceLeaveExactlyOneOpenCode() throws Exception {
        tickets.delay = Duration.ofMillis(200);
        CountDownLatch go = new CountDownLatch(1);
        ExecutorService pool = Executors.newFixedThreadPool(2);
        try {
            List<Future<IssuedClaim>> results = new ArrayList<>();
            for (int i = 0; i < 2; i++) {
                results.add(pool.submit(() -> {
                    go.await();
                    return inTransaction(() -> service.issue(data.student, "admin"));
                }));
            }
            go.countDown();
            IssuedClaim a = results.get(0).get(10, TimeUnit.SECONDS);
            IssuedClaim b = results.get(1).get(10, TimeUnit.SECONDS);

            List<UUID> open = jdbc.queryForList(
                    "SELECT id FROM student_claim WHERE student_id = ? AND revoked_at IS NULL", UUID.class,
                    data.student);
            assertThat(open).hasSize(1);
            // відкритий у core той самий, що зареєстровано в auth останнім
            assertThat(open.getFirst()).isEqualTo(tickets.registered.getLast().id()).isIn(a.claimId(), b.claimId());
        } finally {
            pool.shutdownNow();
        }
    }

    private UUID accountIdOf(UUID studentId) {
        return jdbc.queryForObject("SELECT account_id FROM student WHERE id = ?", UUID.class, studentId);
    }

    private void assertProblem(Supplier<?> call, HttpStatus status, String code) {
        assertThatThrownBy(() -> inTransaction(call)).isInstanceOfSatisfying(ErrorResponseException.class, problem -> {
            assertThat(problem.getStatusCode()).isEqualTo(status);
            assertThat(problem.getBody().getProperties()).containsEntry("code", code);
        });
    }

    private <T> T inTransaction(Supplier<T> call) {
        return transaction.execute(status -> call.get());
    }

    /** Auth in memory: registrations, revocations, states and the failures a test asks for. */
    static final class FakeTickets implements ClaimTicketClient {

        final List<Ticket> registered = Collections.synchronizedList(new ArrayList<>());
        final List<UUID> revoked = new ArrayList<>();
        final Map<UUID, String> states = new HashMap<>();
        volatile String refuseWith;
        volatile boolean unavailable;
        volatile int codeTakenTimes;
        volatile int attempts;
        volatile Duration delay = Duration.ZERO;

        @Override
        public void register(Ticket ticket, String actor) {
            attempts++;
            if (unavailable) {
                throw new Unavailable("down", null);
            }
            if (refuseWith != null) {
                throw new Refused(refuseWith);
            }
            if (codeTakenTimes > 0) {
                codeTakenTimes--;
                throw new Refused("code-taken");
            }
            sleep();
            registered.add(ticket);
        }

        @Override
        public void revoke(UUID ticketId, String actor) {
            if (unavailable) {
                throw new Unavailable("down", null);
            }
            revoked.add(ticketId);
        }

        @Override
        public Optional<String> state(UUID ticketId) {
            if (unavailable) {
                throw new Unavailable("down", null);
            }
            return Optional.ofNullable(states.get(ticketId));
        }

        private void sleep() {
            try {
                Thread.sleep(delay.toMillis());
            } catch (InterruptedException ex) {
                Thread.currentThread().interrupt();
            }
        }
    }
}
