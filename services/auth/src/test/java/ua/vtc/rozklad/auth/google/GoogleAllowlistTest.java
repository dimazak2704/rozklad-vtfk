package ua.vtc.rozklad.auth.google;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.BDDMockito.given;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;

import java.time.Instant;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import ua.vtc.rozklad.auth.account.Account;
import ua.vtc.rozklad.auth.account.AccountRepository;
import ua.vtc.rozklad.auth.account.FederatedIdentities;
import ua.vtc.rozklad.auth.claim.ClaimTicket;
import ua.vtc.rozklad.auth.claim.ClaimTickets;
import ua.vtc.rozklad.auth.config.GoogleProperties;
import ua.vtc.rozklad.auth.login.LoginAttempts.Outcome;

/**
 * The Google allowlist for students: bound by the e-mail of their account like staff, but only with a Workspace
 * account of the college domain, even where staff may use consumer accounts (a wrong link would show one student's
 * grades to another).
 */
class GoogleAllowlistTest {

    private static final Instant NOW = Instant.parse("2026-11-20T08:00:00Z");
    private static final String DOMAIN = "vtc.vn.ua";
    private static final UUID STUDENT_ID = UUID.fromString("c0000000-0000-4000-8000-000000000001");
    private static final UUID TEACHER_ID = UUID.fromString("c0000000-0000-4000-8000-000000000002");

    private final AccountRepository accounts = mock(AccountRepository.class);
    private final FederatedIdentities bindings = mock(FederatedIdentities.class);
    private final ClaimTickets tickets = mock(ClaimTickets.class);
    private static final UUID TICKET = UUID.fromString("c0000000-0000-4000-8000-0000000000aa");
    private static final UUID PREPARED = UUID.fromString("c0000000-0000-4000-8000-0000000000bb");

    @Test
    void aStudentIsBoundByTheEmailOfTheirAccountOnTheFirstSignIn() {
        Account student = account(STUDENT_ID, "student.a@vtc.vn.ua", "STUDENT");
        given(accounts.findByEmail("student.a@vtc.vn.ua")).willReturn(Optional.of(student));
        given(bindings.accountOf("g-1")).willReturn(Optional.empty());
        given(bindings.subjectOf(STUDENT_ID)).willReturn(Optional.empty());
        given(bindings.bind(STUDENT_ID, "g-1", "student.a@vtc.vn.ua", DOMAIN, NOW)).willReturn(true);

        GoogleAllowlist.Decision decision = allowlist(true).decide(
                new GoogleIdentity("g-1", "student.a@vtc.vn.ua", true, DOMAIN), NOW);

        assertThat(decision.outcome()).isEqualTo(Outcome.SUCCESS);
        assertThat(decision.account().id()).isEqualTo(STUDENT_ID);
        verify(accounts).recordLogin(STUDENT_ID, NOW);
    }

    @Test
    void aStudentWithAConsumerGmailIsRefusedEvenWhenStaffMayUseOne() {
        Account student = account(STUDENT_ID, "student.b@gmail.com", "STUDENT");
        given(accounts.findByEmail("student.b@gmail.com")).willReturn(Optional.of(student));
        given(bindings.accountOf("g-2")).willReturn(Optional.empty());

        GoogleAllowlist.Decision decision = allowlist(true).decide(
                new GoogleIdentity("g-2", "student.b@gmail.com", true, null), NOW);

        assertThat(decision.outcome()).isEqualTo(Outcome.DOMAIN_MISMATCH);
        assertThat(decision.accountId()).isEqualTo(STUDENT_ID);
        verify(bindings, never()).bind(any(), anyString(), anyString(), any(), any());
        verify(accounts, never()).recordLogin(any(), any());
    }

    @Test
    void aTeacherWithAConsumerGmailPassesWhenConsumerAccountsAreAllowed() {
        Account teacher = account(TEACHER_ID, "teacher.c@gmail.com", "TEACHER");
        given(accounts.findByEmail("teacher.c@gmail.com")).willReturn(Optional.of(teacher));
        given(bindings.accountOf("g-3")).willReturn(Optional.empty());
        given(bindings.subjectOf(TEACHER_ID)).willReturn(Optional.empty());
        given(bindings.bind(TEACHER_ID, "g-3", "teacher.c@gmail.com", null, NOW)).willReturn(true);

        assertThat(allowlist(true).decide(new GoogleIdentity("g-3", "teacher.c@gmail.com", true, null), NOW)
                .outcome()).isEqualTo(Outcome.SUCCESS);
    }

    @Test
    void aCollegeAddressWithAnotherHostedDomainIsRefused() {
        Account student = account(STUDENT_ID, "student.d@vtc.vn.ua", "STUDENT");
        given(accounts.findByEmail("student.d@vtc.vn.ua")).willReturn(Optional.of(student));
        given(bindings.accountOf("g-4")).willReturn(Optional.empty());

        // споживчий Google-акаунт, зареєстрований на адресу коледжу (hd немає), або чужий Workspace
        assertThat(allowlist(true).decide(new GoogleIdentity("g-4", "student.d@vtc.vn.ua", true, null), NOW)
                .outcome()).isEqualTo(Outcome.DOMAIN_MISMATCH);
        assertThat(allowlist(true).decide(new GoogleIdentity("g-4", "student.d@vtc.vn.ua", true, "other.ua"), NOW)
                .outcome()).isEqualTo(Outcome.DOMAIN_MISMATCH);
        verify(bindings, never()).bind(any(), anyString(), anyString(), any(), any());
    }

    @Test
    void anExistingBindingOfAStudentStillNeedsTheCollegeDomain() {
        Account student = account(STUDENT_ID, "student.e@vtc.vn.ua", "STUDENT");
        given(bindings.accountOf("g-5")).willReturn(Optional.of(STUDENT_ID));
        given(accounts.findById(STUDENT_ID)).willReturn(Optional.of(student));

        // прив'язка зроблена раніше (наприклад, до появи домену в налаштуваннях): правило домену діє все одно
        GoogleAllowlist.Decision decision = allowlist(true).decide(
                new GoogleIdentity("g-5", "student.e@gmail.com", true, null), NOW);

        assertThat(decision.outcome()).isEqualTo(Outcome.DOMAIN_MISMATCH);
        verify(accounts, never()).recordLogin(any(), any());
    }

    @Test
    void withoutAConfiguredDomainAStudentHasNoDomainRule() {
        assertThat(GoogleAllowlist.studentDomainAllows(new GoogleIdentity("g", "s@gmail.com", true, null), null))
                .isTrue();
        assertThat(GoogleAllowlist.studentDomainAllows(new GoogleIdentity("g", "s@vtc.vn.ua", true, DOMAIN), DOMAIN))
                .isTrue();
        assertThat(GoogleAllowlist.studentDomainAllows(new GoogleIdentity("g", "s@gmail.com", true, null), DOMAIN))
                .isFalse();
        assertThat(GoogleAllowlist.studentDomainAllows(new GoogleIdentity("g", "s@vtc.vn.ua", true, null), DOMAIN))
                .isFalse();
    }

    @Test
    void aStudentWithoutAnAccountIsNotAllowedWhateverTheDomain() {
        given(bindings.accountOf("g-6")).willReturn(Optional.empty());
        given(accounts.findByEmail("nobody@vtc.vn.ua")).willReturn(Optional.empty());

        assertThat(allowlist(false).decide(new GoogleIdentity("g-6", "nobody@vtc.vn.ua", true, DOMAIN), NOW)
                .outcome()).isEqualTo(Outcome.NOT_ALLOWED);
    }

    @Test
    void aClaimCreatesThePreparedStudentAccountBindsItAndUsesTheTicket() {
        given(tickets.lockById(TICKET)).willReturn(Optional.of(ticket(null, null, null)));
        given(bindings.accountOf("g-c1")).willReturn(Optional.empty());
        given(accounts.findById(PREPARED)).willReturn(Optional.empty(),
                Optional.of(account(PREPARED, "new.student@vtc.vn.ua", "STUDENT")));
        given(accounts.findByEmail("new.student@vtc.vn.ua")).willReturn(Optional.empty());
        given(bindings.bind(PREPARED, "g-c1", "new.student@vtc.vn.ua", DOMAIN, NOW)).willReturn(true);

        GoogleAllowlist.Decision decision = allowlist(false).decide(
                new GoogleIdentity("g-c1", "new.student@vtc.vn.ua", true, DOMAIN), NOW, Optional.of(TICKET));

        assertThat(decision.outcome()).isEqualTo(Outcome.SUCCESS);
        assertThat(decision.account().id()).isEqualTo(PREPARED);
        verify(accounts).insert(new AccountRepository.NewAccount(PREPARED, null, "new.student@vtc.vn.ua",
                "Зразкова Ніна", Set.of("STUDENT"), null, false), NOW, GoogleAllowlist.CLAIM_ACTOR);
        verify(tickets).markUsed(TICKET, NOW);
    }

    @Test
    void aClaimBindsAnExistingStudentAccountWithoutCreatingOne() {
        given(tickets.lockById(TICKET)).willReturn(Optional.of(ticket(null, null, null)));
        given(bindings.accountOf("g-c2")).willReturn(Optional.empty());
        given(accounts.findById(PREPARED)).willReturn(Optional.of(account(PREPARED, "old@vtc.vn.ua", "STUDENT")));
        given(bindings.subjectOf(PREPARED)).willReturn(Optional.empty());
        given(bindings.bind(PREPARED, "g-c2", "other@vtc.vn.ua", DOMAIN, NOW)).willReturn(true);

        GoogleAllowlist.Decision decision = allowlist(false).decide(
                new GoogleIdentity("g-c2", "other@vtc.vn.ua", true, DOMAIN), NOW, Optional.of(TICKET));

        assertThat(decision.outcome()).isEqualTo(Outcome.SUCCESS);
        verify(accounts, never()).insert(any(), any(), anyString());
        verify(tickets).markUsed(TICKET, NOW);
    }

    @Test
    void aClaimOfAnExistingAccountWithAnAddressOfAnotherAccountIsAConflict() {
        given(tickets.lockById(TICKET)).willReturn(Optional.of(ticket(null, null, null)));
        given(bindings.accountOf("g-t")).willReturn(Optional.empty());
        given(accounts.findById(PREPARED)).willReturn(Optional.of(account(PREPARED, "old@vtc.vn.ua", "STUDENT")));
        given(bindings.subjectOf(PREPARED)).willReturn(Optional.empty());
        given(accounts.findByEmail("t@vtc.vn.ua")).willReturn(Optional.of(account(TEACHER_ID, "t@vtc.vn.ua",
                "TEACHER")));
        given(accounts.findByEmail("s.other@vtc.vn.ua")).willReturn(Optional.of(account(STUDENT_ID,
                "s.other@vtc.vn.ua", "STUDENT")));

        assertThat(allowlist(false).decide(new GoogleIdentity("g-t", "t@vtc.vn.ua", true, DOMAIN), NOW,
                Optional.of(TICKET)).outcome()).isEqualTo(Outcome.CLAIM_CONFLICT);
        assertThat(allowlist(false).decide(new GoogleIdentity("g-t", "s.other@vtc.vn.ua", true, DOMAIN), NOW,
                Optional.of(TICKET)).outcome()).isEqualTo(Outcome.CLAIM_CONFLICT);
        verify(bindings, never()).bind(any(), anyString(), anyString(), any(), any());
        verify(tickets, never()).markUsed(any(), any());
    }

    @Test
    void aClaimOfAnExistingAccountWithItsOwnAddressSucceeds() {
        given(tickets.lockById(TICKET)).willReturn(Optional.of(ticket(null, null, null)));
        given(bindings.accountOf("g-own")).willReturn(Optional.empty());
        Account prepared = account(PREPARED, "own@vtc.vn.ua", "STUDENT");
        given(accounts.findById(PREPARED)).willReturn(Optional.of(prepared));
        given(bindings.subjectOf(PREPARED)).willReturn(Optional.empty());
        given(accounts.findByEmail("own@vtc.vn.ua")).willReturn(Optional.of(prepared));
        given(bindings.bind(PREPARED, "g-own", "own@vtc.vn.ua", DOMAIN, NOW)).willReturn(true);

        assertThat(allowlist(false).decide(new GoogleIdentity("g-own", "own@vtc.vn.ua", true, DOMAIN), NOW,
                Optional.of(TICKET)).outcome()).isEqualTo(Outcome.SUCCESS);
        verify(tickets).markUsed(TICKET, NOW);
    }

    @Test
    void aUsedRevokedExpiredOrMissingTicketIsRefusedAndNothingIsWritten() {
        GoogleIdentity identity = new GoogleIdentity("g-c3", "x@vtc.vn.ua", true, DOMAIN);
        for (ClaimTicket ticket : new ClaimTicket[] {ticket(NOW.minusSeconds(5), null, null),
                ticket(null, NOW.minusSeconds(5), null), ticket(null, null, NOW.minusSeconds(1))}) {
            given(tickets.lockById(TICKET)).willReturn(Optional.of(ticket));
            assertThat(allowlist(false).decide(identity, NOW, Optional.of(TICKET)).outcome())
                    .isEqualTo(Outcome.CLAIM_INVALID);
        }
        given(tickets.lockById(TICKET)).willReturn(Optional.empty());
        assertThat(allowlist(false).decide(identity, NOW, Optional.of(TICKET)).outcome())
                .isEqualTo(Outcome.CLAIM_INVALID);
        verify(accounts, never()).insert(any(), any(), anyString());
        verify(tickets, never()).markUsed(any(), any());
    }

    @Test
    void aClaimNeedsTheCollegeWorkspaceAndTheTicketDomain() {
        given(tickets.lockById(TICKET)).willReturn(Optional.of(ticket(null, null, null)));
        assertThat(allowlist(true).decide(new GoogleIdentity("g-c4", "a@gmail.com", true, null), NOW,
                Optional.of(TICKET)).outcome()).isEqualTo(Outcome.DOMAIN_MISMATCH);

        given(tickets.lockById(TICKET)).willReturn(Optional.of(new ClaimTicket(TICKET, PREPARED, "Зразкова Ніна",
                "Зразкова Н.", "4КІ1", "students.vtc.vn.ua", NOW.plusSeconds(3600), null, null)));
        assertThat(allowlist(false).decide(new GoogleIdentity("g-c4", "a@vtc.vn.ua", true, DOMAIN), NOW,
                Optional.of(TICKET)).outcome()).isEqualTo(Outcome.DOMAIN_MISMATCH);
        assertThat(allowlist(false).decide(new GoogleIdentity("g-c4", "a@vtc.vn.ua", false, DOMAIN), NOW,
                Optional.of(TICKET)).outcome()).isEqualTo(Outcome.EMAIL_UNVERIFIED);
        verify(tickets, never()).markUsed(any(), any());
    }

    @Test
    void aGoogleAccountOfSomeoneElseOrAnAddressInUseIsAConflict() {
        given(tickets.lockById(TICKET)).willReturn(Optional.of(ticket(null, null, null)));
        given(bindings.accountOf("g-teacher")).willReturn(Optional.of(TEACHER_ID));
        assertThat(allowlist(false).decide(new GoogleIdentity("g-teacher", "t@vtc.vn.ua", true, DOMAIN), NOW,
                Optional.of(TICKET)).outcome()).isEqualTo(Outcome.CLAIM_CONFLICT);

        given(bindings.accountOf("g-new")).willReturn(Optional.empty());
        given(accounts.findById(PREPARED)).willReturn(Optional.empty());
        given(accounts.findByEmail("t@vtc.vn.ua")).willReturn(Optional.of(account(TEACHER_ID, "t@vtc.vn.ua",
                "TEACHER")));
        assertThat(allowlist(false).decide(new GoogleIdentity("g-new", "t@vtc.vn.ua", true, DOMAIN), NOW,
                Optional.of(TICKET)).outcome()).isEqualTo(Outcome.CLAIM_CONFLICT);

        // підготований запис уже має інший Google-акаунт
        given(accounts.findById(PREPARED)).willReturn(Optional.of(account(PREPARED, "s@vtc.vn.ua", "STUDENT")));
        given(bindings.subjectOf(PREPARED)).willReturn(Optional.of("g-other"));
        assertThat(allowlist(false).decide(new GoogleIdentity("g-new", "s2@vtc.vn.ua", true, DOMAIN), NOW,
                Optional.of(TICKET)).outcome()).isEqualTo(Outcome.CLAIM_CONFLICT);
        verify(tickets, never()).markUsed(any(), any());
    }

    @Test
    void withoutAClaimTheUsualRulesDecide() {
        given(bindings.accountOf("g-7")).willReturn(Optional.empty());
        given(accounts.findByEmail("nobody@vtc.vn.ua")).willReturn(Optional.empty());

        assertThat(allowlist(false).decide(new GoogleIdentity("g-7", "nobody@vtc.vn.ua", true, DOMAIN), NOW,
                Optional.empty()).outcome()).isEqualTo(Outcome.NOT_ALLOWED);
        verify(tickets, never()).lockById(any());
    }

    private static ClaimTicket ticket(Instant usedAt, Instant revokedAt, Instant expiresAt) {
        return new ClaimTicket(TICKET, PREPARED, "Зразкова Ніна", "Зразкова Н.", "4КІ1", null,
                expiresAt == null ? NOW.plusSeconds(3600) : expiresAt, revokedAt, usedAt);
    }

    private GoogleAllowlist allowlist(boolean allowConsumerAccounts) {
        return new GoogleAllowlist(accounts, bindings, new GoogleProperties("client", "secret", DOMAIN,
                allowConsumerAccounts, false, null, null, null, null, null), tickets);
    }

    private static Account account(UUID id, String email, String role) {
        return new Account(id, null, email, "Тест", null, true, null, false, Set.of(role), null);
    }
}
