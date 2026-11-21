package ua.vtc.rozklad.auth.account;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.BDDMockito.given;
import static org.mockito.BDDMockito.willThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;

import java.sql.SQLException;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.security.crypto.password.PasswordEncoder;
import ua.vtc.rozklad.auth.account.AccountAdministration.AccountPatch;
import ua.vtc.rozklad.auth.account.AccountAdministration.NewAccount;
import ua.vtc.rozklad.auth.account.AccountRuleException.Rule;

/**
 * The STUDENT rules of the internal accounts API without a database: DEC-15 (no STUDENT with a staff role, 409
 * {@code role-combination-forbidden}) and DEC-07 (no password for a student, 422 {@code student-google-only}).
 * The database side (trigger, row lock) is in {@code InternalAccountsControllerIT}.
 */
class AccountAdministrationTest {

    private static final String STRONG = "Lviv-Rivne-Kharkiv-2026";
    private static final UUID ID = UUID.fromString("b0000000-0000-4000-8000-000000000001");

    private final AccountRepository accounts = mock(AccountRepository.class);
    private final PasswordEncoder encoder = mock(PasswordEncoder.class);
    private AccountAdministration administration;

    @BeforeEach
    void setUp() {
        administration = new AccountAdministration(accounts, new PasswordPolicy(12, Set.of()), encoder,
                Clock.fixed(Instant.parse("2026-11-20T08:00:00Z"), ZoneOffset.UTC));
        given(encoder.encode(anyString())).willReturn("{bcrypt}hash");
    }

    @Test
    void aStudentIsCreatedWithoutAPassword() {
        given(accounts.findById(ID)).willReturn(Optional.empty());

        boolean created = administration.create(ID, new NewAccount(null, "s1@vtc.vn.ua", "Студент", Set.of("STUDENT"),
                null, true), "admin");

        assertThat(created).isTrue();
        verify(accounts).insert(eq(new AccountRepository.NewAccount(ID, null, "s1@vtc.vn.ua", "Студент",
                Set.of("STUDENT"), null, false)), any(), eq("admin"));
    }

    @Test
    void aStudentWithAStaffRoleIsRefusedBeforeAnythingIsWritten() {
        given(accounts.findById(ID)).willReturn(Optional.empty());

        assertRefused(() -> administration.create(ID, new NewAccount(null, "s1@vtc.vn.ua", "Студент",
                Set.of("STUDENT", "TEACHER"), null, true), "admin"), Rule.ROLE_COMBINATION_FORBIDDEN);
        assertRefused(() -> administration.create(ID, new NewAccount(null, "s1@vtc.vn.ua", "Студент",
                Set.of("ADMIN", "STUDENT"), null, true), "admin"), Rule.ROLE_COMBINATION_FORBIDDEN);
        verify(accounts, never()).insert(any(), any(), any());
    }

    @Test
    void aStudentWithAPasswordIsRefused() {
        given(accounts.findById(ID)).willReturn(Optional.empty());

        assertRefused(() -> administration.create(ID, new NewAccount("student.one", null, "Студент",
                Set.of("STUDENT"), STRONG, true), "admin"), Rule.STUDENT_GOOGLE_ONLY);
        verify(accounts, never()).insert(any(), any(), any());
    }

    @Test
    void anUnknownRoleIsAValidationError() {
        given(accounts.findById(ID)).willReturn(Optional.empty());

        assertRefused(() -> administration.create(ID, new NewAccount("x.one", null, "X", Set.of("PARENT"), null,
                true), "admin"), Rule.VALIDATION);
    }

    @Test
    void anExistingIdIsLeftUnchangedEvenWhenTheRequestWouldBeRefused() {
        given(accounts.findById(ID)).willReturn(Optional.of(account(Set.of("STUDENT"), null)));

        // ідемпотентність за id: повтор після тайм-ауту нічого не перевіряє й не змінює
        assertThat(administration.create(ID, new NewAccount(null, "s1@vtc.vn.ua", "Студент",
                Set.of("STUDENT", "TEACHER"), null, true), "admin")).isFalse();
        verify(accounts, never()).insert(any(), any(), any());
    }

    @Test
    void addingAStaffRoleToAStudentIsRefused() {
        lockable(account(Set.of("STUDENT"), null));

        assertRefused(() -> administration.update(ID, new AccountPatch(null, null, null, Set.of("STUDENT", "ADMIN")),
                "admin"), Rule.ROLE_COMBINATION_FORBIDDEN);
        verify(accounts, never()).replaceRoles(any(), any());
    }

    @Test
    void aStaffAccountWithAPasswordCannotBecomeAStudent() {
        lockable(account(Set.of("TEACHER"), "{bcrypt}old"));

        assertRefused(() -> administration.update(ID, new AccountPatch(null, null, null, Set.of("STUDENT")), "admin"),
                Rule.STUDENT_GOOGLE_ONLY);
        verify(accounts, never()).replaceRoles(any(), any());
    }

    @Test
    void aGoogleOnlyTeacherMayBecomeAStudentAndTheRowIsLockedFirst() {
        lockable(account(Set.of("TEACHER"), null));

        administration.update(ID, new AccountPatch(null, null, null, Set.of("STUDENT")), "admin");

        var order = org.mockito.Mockito.inOrder(accounts);
        order.verify(accounts).lockRow(ID);
        order.verify(accounts).replaceRoles(ID, Set.of("STUDENT"));
    }

    @Test
    void theTriggerOfAParallelChangeIsMappedToTheSameRefusal() {
        lockable(account(Set.of("TEACHER"), null));
        willThrow(new DataIntegrityViolationException("refused", new SQLException(
                "ERROR: account cannot combine STUDENT with a staff role (constraint ck_account_role_combination)")))
                .given(accounts).replaceRoles(ID, Set.of("ADMIN", "TEACHER"));

        assertRefused(() -> administration.update(ID, new AccountPatch(null, null, null, Set.of("ADMIN", "TEACHER")),
                "admin"), Rule.ROLE_COMBINATION_FORBIDDEN);
    }

    @Test
    void anUnknownAccountIsNotFoundWhenLocking() {
        given(accounts.lockRow(ID)).willReturn(false);

        assertRefused(() -> administration.update(ID, new AccountPatch(null, null, "X", null), "admin"),
                Rule.NOT_FOUND);
    }

    @Test
    void aPasswordLinkForAStudentIsRefused() {
        lockable(account(Set.of("STUDENT"), null));

        assertRefused(() -> administration.setPassword(ID, STRONG, "admin"), Rule.STUDENT_GOOGLE_ONLY);
        verify(accounts, never()).setPassword(any(), any(), any(), any());
        verify(accounts, never()).deleteSignIns(any());
    }

    @Test
    void aNewPasswordChecksTheRolesUnderTheRowLock() {
        lockable(account(Set.of("TEACHER"), null));
        given(accounts.deleteSignIns(ID)).willReturn(new int[] {0, 0});

        administration.setPassword(ID, STRONG, "admin");

        var order = org.mockito.Mockito.inOrder(accounts);
        order.verify(accounts).lockRow(ID);
        order.verify(accounts).findById(ID);
        order.verify(accounts).setPassword(eq(ID), eq("{bcrypt}hash"), any(), eq("admin"));
    }

    @Test
    void aPasswordForAnUnknownAccountIsNotFound() {
        given(accounts.lockRow(ID)).willReturn(false);

        assertRefused(() -> administration.setPassword(ID, STRONG, "admin"), Rule.NOT_FOUND);
        verify(accounts, never()).setPassword(any(), any(), any(), any());
    }

    @Test
    void theRefusalsCarryStableTypesAndStatuses() {
        assertThat(Rule.ROLE_COMBINATION_FORBIDDEN.status()).isEqualTo(409);
        assertThat(Rule.ROLE_COMBINATION_FORBIDDEN.type()).isEqualTo("role-combination-forbidden");
        assertThat(Rule.STUDENT_GOOGLE_ONLY.status()).isEqualTo(422);
        assertThat(Rule.STUDENT_GOOGLE_ONLY.type()).isEqualTo("student-google-only");
    }

    private void lockable(Account account) {
        given(accounts.lockRow(ID)).willReturn(true);
        given(accounts.findById(ID)).willReturn(Optional.of(account));
    }

    private static Account account(Set<String> roles, String passwordHash) {
        return new Account(ID, null, "person@vtc.vn.ua", "Особа", passwordHash, true, null, false, roles, null);
    }

    private static void assertRefused(org.assertj.core.api.ThrowableAssert.ThrowingCallable call, Rule rule) {
        assertThatThrownBy(call).isInstanceOfSatisfying(AccountRuleException.class,
                refused -> assertThat(refused.rule()).isEqualTo(rule));
    }
}
