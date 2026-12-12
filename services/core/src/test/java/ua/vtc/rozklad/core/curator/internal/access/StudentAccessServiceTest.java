package ua.vtc.rozklad.core.curator.internal.access;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyCollection;
import static org.mockito.ArgumentMatchers.argThat;
import static org.mockito.BDDMockito.given;
import static org.mockito.BDDMockito.then;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;

import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.web.ErrorResponseException;
import ua.vtc.rozklad.core.contingent.StudentClaims;
import ua.vtc.rozklad.core.contingent.StudentClaims.IssuedClaim;
import ua.vtc.rozklad.core.contingent.StudentRef;
import ua.vtc.rozklad.core.curator.internal.access.AccessRoster.Claim;
import ua.vtc.rozklad.core.curator.internal.access.AccessRoster.Group;
import ua.vtc.rozklad.core.curator.internal.access.AccessRoster.Row;
import ua.vtc.rozklad.core.curator.internal.access.StudentAccessDtos.AccessStage;
import ua.vtc.rozklad.core.curator.internal.access.StudentAccessDtos.ClaimDto;
import ua.vtc.rozklad.core.curator.internal.access.StudentAccessDtos.ClaimState;
import ua.vtc.rozklad.core.curator.internal.access.StudentAccessDtos.GroupAccessDto;
import ua.vtc.rozklad.core.curator.internal.access.StudentAccessDtos.StudentAccessDto;
import ua.vtc.rozklad.core.curator.internal.access.StudentAccessDtos.TelegramState;
import ua.vtc.rozklad.core.identity.AccountProvisioning;
import ua.vtc.rozklad.core.identity.AccountProvisioning.AccountState;
import ua.vtc.rozklad.core.shared.FeatureProperties;
import ua.vtc.rozklad.core.shared.error.NotFoundException;
import ua.vtc.rozklad.core.shared.security.CurrentUser;

/**
 * The access panel's rules without a database: stages from the account state and the claim code, roster order,
 * counts, the three Telegram states, auth down (503 passes through), the curator scope of a claim code.
 */
class StudentAccessServiceTest {

    private static final Instant NOW = Instant.parse("2026-11-20T08:00:00Z");
    private static final LocalDate TODAY = LocalDate.of(2026, 11, 20);
    private static final UUID GROUP = UUID.fromString("5f1c2a60-0000-4000-8000-000000000041");
    private static final CurrentUser CURATOR = new CurrentUser(UUID.randomUUID(), "krentsin", Set.of("TEACHER"));

    private final AccessRoster roster = mock(AccessRoster.class);
    private final AccountProvisioning accounts = mock(AccountProvisioning.class);
    private final TelegramBindings telegram = mock(TelegramBindings.class);
    private final StudentClaims claims = mock(StudentClaims.class);
    private final Clock clock = Clock.fixed(NOW, ZoneId.of("Europe/Kyiv"));

    private final StudentRef signedIn = new StudentRef(UUID.randomUUID(), "Тестенко", "Олег", null);
    private final StudentRef granted = new StudentRef(UUID.randomUUID(), "Вигадан", "Ніна", "Петрівна");
    private final StudentRef withCode = new StudentRef(UUID.randomUUID(), "Модельна", "Марія", null);
    private final StudentRef expired = new StudentRef(UUID.randomUUID(), "Зразкова", "Ігор", null);
    private final StudentRef off = new StudentRef(UUID.randomUUID(), "Пробний", "Петро", null);
    private final UUID signedInAccount = UUID.randomUUID();
    private final UUID grantedAccount = UUID.randomUUID();
    private final UUID offAccount = UUID.randomUUID();

    @BeforeEach
    void roster() {
        given(roster.group(GROUP, CURATOR)).willReturn(Optional.of(new Group(GROUP, "4КІ1", true)));
        given(roster.roster(GROUP, TODAY)).willReturn(List.of(
                new Row(off, offAccount, true, null),
                new Row(withCode, null, false,
                        new Claim(null, NOW.plusSeconds(3600), NOW.minusSeconds(3600))),
                new Row(signedIn, signedInAccount, true, null),
                new Row(expired, null, true, new Claim(null, NOW.minusSeconds(1), NOW.minusSeconds(72 * 3600))),
                new Row(granted, grantedAccount, true, null)));
        given(accounts.states(anyCollection())).willReturn(Map.of(signedInAccount, AccountState.SIGNED_IN,
                grantedAccount, AccountState.GRANTED, offAccount, AccountState.DISABLED));
    }

    @Test
    void theRosterIsInRosterOrderWithAStagePerStudentAndTotals() {
        given(telegram.linkedStudents(any(), anyCollection())).willReturn(Set.of(signedIn.id(), UUID.randomUUID()));

        GroupAccessDto panel = service(true).panel(GROUP, CURATOR);

        assertThat(panel.group().code()).isEqualTo("4КІ1");
        assertThat(panel.asOf()).isEqualTo(TODAY);
        assertThat(panel.students()).extracting(row -> row.student().fullName())
                .containsExactly("Вигадан Ніна Петрівна", "Зразкова Ігор", "Модельна Марія", "Пробний Петро",
                        "Тестенко Олег");
        assertThat(panel.students()).extracting(StudentAccessDto::stage).containsExactly(AccessStage.INVITED,
                AccessStage.NO_ACCESS, AccessStage.INVITED, AccessStage.DISABLED, AccessStage.CONNECTED);
        assertThat(panel.students()).extracting(StudentAccessDto::account).containsExactly(AccountState.GRANTED,
                AccountState.NONE, AccountState.NONE, AccountState.DISABLED, AccountState.SIGNED_IN);
        assertThat(panel.students().get(1).claim().state()).isEqualTo(ClaimState.EXPIRED);
        assertThat(panel.students().get(2).claim().state()).isEqualTo(ClaimState.OPEN);
        assertThat(panel.students().get(2).hasEmail()).isFalse();
        assertThat(panel.students()).extracting(StudentAccessDto::telegram)
                .containsExactly(false, false, false, false, true);
        assertThat(panel.telegram()).isEqualTo(TelegramState.CHECKED);
        assertThat(panel.counts().total()).isEqualTo(5);
        assertThat(panel.counts().connected()).isEqualTo(1);
        assertThat(panel.counts().invited()).isEqualTo(2);
        assertThat(panel.counts().noAccess()).isEqualTo(1);
        assertThat(panel.counts().disabled()).isEqualTo(1);
        // студент чужої групи з відповіді notification не рахується
        assertThat(panel.counts().telegram()).isEqualTo(1);
        // лише прив'язані облікові записи, одним запитом
        then(accounts).should().states(argThat(ids -> ids.size() == 3
                && ids.containsAll(List.of(signedInAccount, grantedAccount, offAccount))));
    }

    @Test
    void withTheBotOffNotificationIsNotAskedAndNobodyIsMarked() {
        GroupAccessDto panel = service(false).panel(GROUP, CURATOR);

        assertThat(panel.telegram()).isEqualTo(TelegramState.OFF);
        assertThat(panel.students()).allSatisfy(row -> assertThat(row.telegram()).isNull());
        assertThat(panel.counts().telegram()).isZero();
        then(telegram).shouldHaveNoInteractions();
    }

    @Test
    void notificationDownStillAnswersTheAccountsAndSaysTelegramIsUnknown() {
        given(telegram.linkedStudents(any(), anyCollection()))
                .willThrow(new TelegramBindings.Unavailable("down", null));

        GroupAccessDto panel = service(true).panel(GROUP, CURATOR);

        assertThat(panel.telegram()).isEqualTo(TelegramState.UNAVAILABLE);
        assertThat(panel.students()).allSatisfy(row -> assertThat(row.telegram()).isNull());
        assertThat(panel.counts().connected()).isEqualTo(1);
    }

    @Test
    void authDownIsA503() {
        given(accounts.states(anyCollection())).willThrow(new ErrorResponseException(HttpStatus.SERVICE_UNAVAILABLE));

        assertThatThrownBy(() -> service(true).panel(GROUP, CURATOR))
                .isInstanceOfSatisfying(ErrorResponseException.class,
                        e -> assertThat(e.getStatusCode()).isEqualTo(HttpStatus.SERVICE_UNAVAILABLE));
        then(telegram).shouldHaveNoInteractions();
    }

    @Test
    void anEmptyRosterAsksNeitherAuthNorNotification() {
        given(roster.roster(GROUP, TODAY)).willReturn(List.of());

        GroupAccessDto panel = service(true).panel(GROUP, CURATOR);

        assertThat(panel.students()).isEmpty();
        assertThat(panel.counts().total()).isZero();
        then(accounts).should(never()).states(anyCollection());
        then(telegram).shouldHaveNoInteractions();
    }

    @Test
    void aGroupTheCallerDoesNotCurateIs404() {
        UUID other = UUID.randomUUID();
        given(roster.group(other, CURATOR)).willReturn(Optional.empty());

        assertThatThrownBy(() -> service(true).panel(other, CURATOR)).isInstanceOf(NotFoundException.class);
        then(accounts).shouldHaveNoInteractions();
    }

    @Test
    void theCuratorIssuesACodeOnlyForAStudentOfTheOwnGroupToday() {
        IssuedClaim issued = new IssuedClaim(UUID.randomUUID(), withCode.id(), "7KD2MQX4PA", "Модельна Марія",
                "4КІ1", NOW.plusSeconds(72 * 3600), 0);
        given(roster.studentGroup(withCode.id(), TODAY, CURATOR))
                .willReturn(Optional.of(new Group(GROUP, "4КІ1", true)));
        given(claims.issue(withCode.id(), "krentsin")).willReturn(issued);

        assertThat(service(true).issueClaim(withCode.id(), CURATOR)).isSameAs(issued);

        UUID stranger = UUID.randomUUID();
        given(roster.studentGroup(stranger, TODAY, CURATOR)).willReturn(Optional.empty());
        assertThatThrownBy(() -> service(true).issueClaim(stranger, CURATOR)).isInstanceOf(NotFoundException.class);
        then(claims).should(never()).issue(stranger, "krentsin");
    }

    @Test
    void stagesFollowTheAccountFirstThenAnOpenCode() {
        ClaimDto open = new ClaimDto(ClaimState.OPEN, NOW, NOW);
        ClaimDto revoked = new ClaimDto(ClaimState.REVOKED, NOW, NOW);
        assertThat(StudentAccessService.stage(AccountState.SIGNED_IN, revoked)).isEqualTo(AccessStage.CONNECTED);
        assertThat(StudentAccessService.stage(AccountState.DISABLED, open)).isEqualTo(AccessStage.DISABLED);
        assertThat(StudentAccessService.stage(AccountState.GRANTED, null)).isEqualTo(AccessStage.INVITED);
        assertThat(StudentAccessService.stage(AccountState.NONE, open)).isEqualTo(AccessStage.INVITED);
        assertThat(StudentAccessService.stage(AccountState.NONE, revoked)).isEqualTo(AccessStage.NO_ACCESS);
        assertThat(StudentAccessService.stage(AccountState.NONE, null)).isEqualTo(AccessStage.NO_ACCESS);
    }

    @Test
    void aCodeIsOpenUntilItsExpiryUnlessRevoked() {
        Instant expires = NOW.plusSeconds(60);
        assertThat(StudentAccessService.claim(null, NOW)).isNull();
        assertThat(StudentAccessService.claim(new Claim(null, expires, NOW), NOW).state()).isEqualTo(ClaimState.OPEN);
        assertThat(StudentAccessService.claim(new Claim(null, expires, NOW), expires).state())
                .isEqualTo(ClaimState.EXPIRED);
        assertThat(StudentAccessService.claim(new Claim(NOW, expires, NOW), NOW).state())
                .isEqualTo(ClaimState.REVOKED);
    }

    private StudentAccessService service(boolean telegramOn) {
        return new StudentAccessService(roster, accounts, telegram, claims, new FeatureProperties(telegramOn),
                mock(PlatformTransactionManager.class), clock);
    }
}
