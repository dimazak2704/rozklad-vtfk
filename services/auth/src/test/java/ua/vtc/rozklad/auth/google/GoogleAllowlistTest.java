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

    private GoogleAllowlist allowlist(boolean allowConsumerAccounts) {
        return new GoogleAllowlist(accounts, bindings, new GoogleProperties("client", "secret", DOMAIN,
                allowConsumerAccounts, false, null, null, null, null, null));
    }

    private static Account account(UUID id, String email, String role) {
        return new Account(id, null, email, "Тест", null, true, null, false, Set.of(role), null);
    }
}
