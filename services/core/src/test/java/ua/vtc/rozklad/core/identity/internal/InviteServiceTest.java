package ua.vtc.rozklad.core.identity.internal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.BDDMockito.given;
import static org.mockito.Mockito.mock;

import java.net.URI;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.web.ErrorResponseException;
import ua.vtc.rozklad.core.catalog.CatalogQueries;
import ua.vtc.rozklad.core.catalog.Teacher;
import ua.vtc.rozklad.core.catalog.TeacherRepository;
import ua.vtc.rozklad.core.identity.Invite;
import ua.vtc.rozklad.core.identity.InviteRepository;
import ua.vtc.rozklad.core.identity.InviteStatus;
import ua.vtc.rozklad.core.identity.internal.IdentityProvider.Account;
import ua.vtc.rozklad.core.identity.internal.IdentityProvider.AccountRevokedException;
import ua.vtc.rozklad.core.identity.internal.InviteDtos.InviteCreatedDto;
import ua.vtc.rozklad.core.shared.AppProperties;
import ua.vtc.rozklad.core.shared.error.BusinessRuleException;
import ua.vtc.rozklad.core.shared.error.ConflictException;
import ua.vtc.rozklad.core.shared.error.FieldValidationException;
import ua.vtc.rozklad.core.shared.error.NotFoundException;
import ua.vtc.rozklad.core.shared.security.Roles;

/** Invite flow rules (ARCHITECTURE §6) with an in-memory identity provider. */
class InviteServiceTest {

    private static final Instant NOW = Instant.parse("2026-11-07T10:00:00Z");
    private static final IdentityProperties PROPERTIES =
            new IdentityProperties(Duration.ofDays(7), Duration.ofHours(24));

    private final InviteRepository invites = mock(InviteRepository.class);
    private final TeacherRepository teachers = mock(TeacherRepository.class);
    private final FakeIdentityProvider auth = new FakeIdentityProvider();
    private final InviteService service = new InviteService(invites, teachers, mock(CatalogQueries.class), auth,
            PROPERTIES, new AppProperties(URI.create("http://localhost:5180")), new AccountEmails(auth),
            mock(AccountLinkLocks.class), Clock.fixed(NOW, ZoneId.of("Europe/Kyiv")));

    private Teacher teacher;

    @BeforeEach
    void setUp() {
        TransactionSynchronizationManager.initSynchronization();
        teacher = new Teacher("Кренцін", "Кренцін М.Д.", "Кренцін");
        teacher.setFirstName("Микола");
        given(teachers.findById(teacher.getId())).willReturn(Optional.of(teacher));
        given(invites.save(any(Invite.class))).willAnswer(call -> call.getArgument(0));
        given(invites.findAllByTeacherIdAndUsedAtIsNullAndRevokedAtIsNull(any())).willReturn(List.of());
    }

    @AfterEach
    void tearDown() {
        TransactionSynchronizationManager.clearSynchronization();
    }

    @Test
    void createStoresOnlyTheHashAndRevokesOlderInvites() {
        Invite older = new Invite(teacher.getId(), "a".repeat(64), NOW.plusSeconds(60), "admin");
        given(invites.findAllByTeacherIdAndUsedAtIsNullAndRevokedAtIsNull(teacher.getId())).willReturn(List.of(older));

        InviteCreatedDto created = service.create(teacher.getId(), "admin");

        assertThat(created.token()).matches("[A-Za-z0-9_-]{43}");
        assertThat(created.url()).isEqualTo("http://localhost:5180/invite/" + created.token());
        assertThat(created.expiresAt()).isEqualTo(NOW.plus(Duration.ofDays(7)));
        assertThat(older.status(NOW)).isEqualTo(InviteStatus.REVOKED);
        org.mockito.Mockito.verify(invites).save(org.mockito.ArgumentMatchers.argThat(invite ->
                invite.getTokenHash().equals(InviteTokens.hash(created.token()))
                        && !invite.getTokenHash().contains(created.token())));
    }

    @Test
    void inactiveOrUnknownTeacherGetsNoInvite() {
        teacher.setActive(false);
        assertThatThrownBy(() -> service.create(teacher.getId(), "admin"))
                .isInstanceOfSatisfying(BusinessRuleException.class,
                        error -> assertThat(error.getCode()).isEqualTo("TEACHER_INACTIVE"));

        UUID unknown = UUID.randomUUID();
        given(teachers.findById(unknown)).willReturn(Optional.empty());
        assertThatThrownBy(() -> service.create(unknown, "admin")).isInstanceOf(FieldValidationException.class);
    }

    /** The teacher left after the invite was sent: no account from it, until the catalog says he is active again. */
    @Test
    void anOpenInviteOfATeacherMarkedInactiveGivesNoAccount() {
        String token = activeInvite();
        teacher.setActive(false);

        assertThat(service.inspect(token)).satisfies(info -> {
            assertThat(info.valid()).isFalse();
            assertThat(info.status()).isEqualTo(InviteStatus.REVOKED);
        });
        assertThatThrownBy(() -> service.accept(token, "krentsin", "secret-password"))
                .isInstanceOfSatisfying(BusinessRuleException.class, error -> {
                    assertThat(error.getCode()).isEqualTo("TEACHER_INACTIVE");
                    assertThat(error.getMessage()).contains("Зверніться до навчальної частини");
                });
        assertThat(auth.count()).isZero();
        assertThat(teacher.getAccountId()).isNull();

        teacher.setActive(true);
        assertThat(service.accept(token, "krentsin", "secret-password").username()).isEqualTo("krentsin");
    }

    @Test
    void acceptCreatesTheAccountWithTeacherRoleAndLinksIt() {
        String token = activeInvite();
        Invite another = new Invite(teacher.getId(), "b".repeat(64), NOW.plusSeconds(600), "admin");
        given(invites.findAllByTeacherIdAndUsedAtIsNullAndRevokedAtIsNull(teacher.getId())).willReturn(List.of(another));

        assertThat(service.accept(token, " Krentsin ", "secret-password").username()).isEqualTo("krentsin");

        FakeIdentityProvider.User user = auth.byUsername("krentsin").orElseThrow();
        assertThat(user.roles()).containsExactly(Roles.TEACHER);
        assertThat(user.password()).isEqualTo("secret-password");
        assertThat(user.displayName()).isEqualTo("Кренцін Микола");
        assertThat(user.email()).isNull();
        assertThat(teacher.getAccountId()).isEqualTo(user.id());
        assertThat(stored(token).status(NOW)).isEqualTo(InviteStatus.USED);
        assertThat(another.status(NOW)).isEqualTo(InviteStatus.REVOKED);
    }

    @Test
    void expiredUsedAndRevokedInvitesAreGone() {
        String expired = invite(NOW.minusSeconds(1));
        assertGone(expired, InviteStatus.EXPIRED);

        String used = activeInvite();
        stored(used).markUsed(NOW.minusSeconds(60));
        assertGone(used, InviteStatus.USED);

        String revoked = activeInvite();
        stored(revoked).revoke(NOW.minusSeconds(60));
        assertGone(revoked, InviteStatus.REVOKED);

        assertThat(auth.count()).isZero();
    }

    @Test
    void unknownOrMalformedTokenIsNotFound() {
        assertThatThrownBy(() -> service.accept("not-a-token", "krentsin", "secret-password"))
                .isInstanceOf(NotFoundException.class);
        String unknown = InviteTokens.newToken();
        given(invites.lockByTokenHash(InviteTokens.hash(unknown))).willReturn(Optional.empty());
        assertThatThrownBy(() -> service.accept(unknown, "krentsin", "secret-password"))
                .isInstanceOf(NotFoundException.class);
    }

    @Test
    void takenUsernameIsAConflictAndTheInviteStaysUsable() {
        auth.existingUser("krentsin", "other", true);
        String token = activeInvite();

        assertThatThrownBy(() -> service.accept(token, "krentsin", "secret-password"))
                .isInstanceOf(ConflictException.class)
                .hasMessageContaining("«krentsin» уже зайняте");
        assertThat(stored(token).status(NOW)).isEqualTo(InviteStatus.ACTIVE);
        assertThat(teacher.getAccountId()).isNull();
    }

    @Test
    void linkedTeacherGetsAccessBackUnderTheSameUsername() {
        UUID account = auth.existingUser("krentsin", "forgotten", false);
        teacher.setAccountId(account);
        String token = activeInvite();

        service.accept(token, "krentsin", "new-password");

        assertThat(auth.user(account)).hasValueSatisfying(user -> {
            assertThat(user.enabled()).isTrue();
            assertThat(user.password()).isEqualTo("new-password");
            assertThat(user.roles()).contains(Roles.TEACHER);
        });
        assertThat(auth.count()).isEqualTo(1);
    }

    @Test
    void linkedTeacherCannotTakeAnotherUsernameAndIsNotToldTheirs() {
        teacher.setAccountId(auth.existingUser("krentsin", "forgotten", false));
        String token = activeInvite();

        assertThatThrownBy(() -> service.accept(token, "mykola", "new-password"))
                .isInstanceOf(ConflictException.class)
                .hasMessageContaining("не підходить")
                .hasMessageNotContaining("krentsin");
    }

    @Test
    void noInviteForATeacherWhoAlreadySignsIn() {
        UUID withPassword = auth.existingUser("krentsin", "in-use", true);
        teacher.setAccountId(withPassword);

        assertThatThrownBy(() -> service.create(teacher.getId(), "admin"))
                .isInstanceOfSatisfying(BusinessRuleException.class, error -> {
                    assertThat(error.getCode()).isEqualTo("TEACHER_HAS_ACCOUNT");
                    assertThat(error.getMessage()).contains("посилання для пароля");
                });

        UUID googleOnly = auth.grantedByEmail("krentsin@college.example", Set.of(Roles.TEACHER));
        auth.linkGoogle(googleOnly);
        teacher.setAccountId(googleOnly);
        assertThatThrownBy(() -> service.create(teacher.getId(), "admin"))
                .isInstanceOfSatisfying(BusinessRuleException.class,
                        error -> assertThat(error.getCode()).isEqualTo("TEACHER_HAS_ACCOUNT"));
        org.mockito.Mockito.verify(invites, org.mockito.Mockito.never()).save(any(Invite.class));
    }

    /** An invite issued before the account came into use (or before this rule) does not reset its password. */
    @Test
    void anOlderInviteDoesNotResetThePasswordOfAnAccountInUse() {
        UUID account = auth.existingUser("krentsin", "in-use", true);
        teacher.setAccountId(account);
        String token = activeInvite();

        assertThatThrownBy(() -> service.accept(token, "krentsin", "attacker-password"))
                .isInstanceOfSatisfying(BusinessRuleException.class, error -> {
                    assertThat(error.getCode()).isEqualTo("TEACHER_HAS_ACCOUNT");
                    assertThat(error.getMessage()).doesNotContain("krentsin");
                });
        assertThat(auth.user(account).orElseThrow().password()).isEqualTo("in-use");
    }

    @Test
    void aDemoAccountIsNeverTurnedBackOnByAnInvite() {
        UUID demo = auth.existingUser("krentsin", "demo-password", false);
        auth.markDemo(demo);
        teacher.setAccountId(demo);

        assertThatThrownBy(() -> service.create(teacher.getId(), "admin"))
                .isInstanceOfSatisfying(BusinessRuleException.class,
                        error -> assertThat(error.getCode()).isEqualTo("INVITE_NOT_FOR_DEMO"));
        String token = activeInvite();
        assertThatThrownBy(() -> service.accept(token, "krentsin", "another-password"))
                .isInstanceOfSatisfying(BusinessRuleException.class,
                        error -> assertThat(error.getCode()).isEqualTo("INVITE_NOT_FOR_DEMO"));
        assertThat(auth.user(demo).orElseThrow().enabled()).isFalse();
    }

    @Test
    void anInviteNeverResetsThePasswordOfAnAdminAndDoesNotNameTheAccount() {
        UUID account = auth.usableAdmin("zavuch");
        auth.grantRole(account, Roles.TEACHER);
        teacher.setAccountId(account);
        String token = activeInvite();

        for (String username : List.of("zavuch", "someone")) {
            assertThatThrownBy(() -> service.accept(token, username, "attacker-password"))
                    .isInstanceOfSatisfying(BusinessRuleException.class, error -> {
                        assertThat(error.getCode()).isEqualTo("INVITE_NOT_FOR_ADMIN");
                        assertThat(error.getMessage()).contains("посилання для пароля").doesNotContain("zavuch");
                    });
        }
        assertThat(auth.user(account)).hasValueSatisfying(user -> {
            assertThat(user.password()).isEqualTo("Admin-Password-2026");
            assertThat(user.username()).isEqualTo("zavuch");
        });
        assertThat(stored(token).status(NOW)).isEqualTo(InviteStatus.ACTIVE);
    }

    @Test
    void anInviteWithAnEmailNeverChangesTheAddressOfAnAdmin() {
        UUID account = auth.grantedByEmail("zavuch@college.example", Set.of(Roles.ADMIN, Roles.TEACHER));
        teacher.setAccountId(account);

        assertThatThrownBy(() -> service.create(teacher.getId(), "intruder@college.example", "admin"))
                .isInstanceOfSatisfying(BusinessRuleException.class, error -> {
                    assertThat(error.getCode()).isEqualTo("INVITE_NOT_FOR_ADMIN");
                    assertThat(error.getMessage()).contains("«Доступах»");
                });
        assertThat(auth.user(account).orElseThrow().email()).isEqualTo("zavuch@college.example");
        org.mockito.Mockito.verify(invites, org.mockito.Mockito.never()).save(any(Invite.class));
    }

    @Test
    void anInviteNeverResetsThePasswordOfADispatcher() {
        UUID account = auth.existingUser("dyspetcher", "Dispatcher-Password-2026", true);
        auth.grantRole(account, Roles.DISPATCHER);
        auth.grantRole(account, Roles.TEACHER);
        teacher.setAccountId(account);
        String token = activeInvite();

        assertThatThrownBy(() -> service.accept(token, "dyspetcher", "attacker-password"))
                .isInstanceOfSatisfying(BusinessRuleException.class, error -> {
                    assertThat(error.getCode()).isEqualTo("INVITE_NOT_FOR_ADMIN");
                    assertThat(error.getMessage()).contains("посилання для пароля").doesNotContain("dyspetcher");
                });
        assertThat(auth.user(account)).hasValueSatisfying(user -> {
            assertThat(user.password()).isEqualTo("Dispatcher-Password-2026");
            assertThat(user.username()).isEqualTo("dyspetcher");
        });
        assertThat(stored(token).status(NOW)).isEqualTo(InviteStatus.ACTIVE);
    }

    @Test
    void anInviteWithAnEmailNeverChangesTheAddressOfADispatcher() {
        UUID account = auth.grantedByEmail("dispatcher@college.example", Set.of(Roles.DISPATCHER, Roles.TEACHER));
        teacher.setAccountId(account);

        assertThatThrownBy(() -> service.create(teacher.getId(), "intruder@college.example", "admin"))
                .isInstanceOfSatisfying(BusinessRuleException.class, error -> {
                    assertThat(error.getCode()).isEqualTo("INVITE_NOT_FOR_ADMIN");
                    assertThat(error.getMessage()).contains("адміністратора чи диспетчера").contains("«Доступах»");
                });
        assertThat(auth.user(account).orElseThrow().email()).isEqualTo("dispatcher@college.example");
        org.mockito.Mockito.verify(invites, org.mockito.Mockito.never()).save(any(Invite.class));
    }

    @Test
    void anInviteDoesNotGiveADispatcherGrantedByEmailAUsernameOrAPassword() {
        UUID account = auth.grantedByEmail("dispatcher@college.example", Set.of(Roles.DISPATCHER));
        teacher.setAccountId(account);
        String token = activeInvite();

        assertThatThrownBy(() -> service.accept(token, "intruder", "attacker-password"))
                .isInstanceOfSatisfying(BusinessRuleException.class,
                        error -> assertThat(error.getCode()).isEqualTo("INVITE_NOT_FOR_ADMIN"));
        assertThat(auth.user(account)).hasValueSatisfying(user -> {
            assertThat(user.username()).isNull();
            assertThat(user.password()).isNull();
        });
        assertThat(auth.byUsername("intruder")).isEmpty();
    }

    @Test
    void anInviteDoesNotGiveAnAdminGrantedByEmailAUsernameOrAPassword() {
        UUID account = auth.grantedByEmail("zavuch@college.example", Set.of(Roles.ADMIN));
        teacher.setAccountId(account);
        String token = activeInvite();

        assertThatThrownBy(() -> service.accept(token, "intruder", "attacker-password"))
                .isInstanceOfSatisfying(BusinessRuleException.class,
                        error -> assertThat(error.getCode()).isEqualTo("INVITE_NOT_FOR_ADMIN"));
        assertThat(auth.user(account)).hasValueSatisfying(user -> {
            assertThat(user.username()).isNull();
            assertThat(user.password()).isNull();
        });
        assertThat(auth.byUsername("intruder")).isEmpty();
    }

    @Test
    void aPasswordLinkLivesADayAndAnInviteAWeek() {
        UUID account = auth.usableAdmin("zavuch");

        assertThat(service.createPasswordLink(account, "admin").expiresAt()).isEqualTo(NOW.plus(Duration.ofHours(24)));
        assertThat(service.create(teacher.getId(), "admin").expiresAt()).isEqualTo(NOW.plus(Duration.ofDays(7)));
    }

    @Test
    void accountDeletedInAuthIsCreatedAgain() {
        UUID deleted = UUID.randomUUID();
        teacher.setAccountId(deleted);
        String token = activeInvite();

        service.accept(token, "krentsin", "new-password");

        assertThat(teacher.getAccountId()).isNotEqualTo(deleted)
                .isEqualTo(auth.byUsername("krentsin").orElseThrow().id());
    }

    @Test
    void signInServiceDownIsServiceUnavailable() {
        auth.goDown();
        String token = activeInvite();

        assertThatThrownBy(() -> service.accept(token, "krentsin", "secret-password"))
                .isInstanceOfSatisfying(ErrorResponseException.class,
                        error -> assertThat(error.getStatusCode()).isEqualTo(HttpStatus.SERVICE_UNAVAILABLE));
        assertThat(stored(token).status(NOW)).isEqualTo(InviteStatus.ACTIVE);
    }

    @Test
    void createdAccountIsRemovedWhenTheTransactionDoesNotCommit() {
        // auth зберіг запис, але відповідь не дійшла: компенсація все одно знає його id
        auth.failAfterNextCreate();
        String token = activeInvite();

        assertThatThrownBy(() -> service.accept(token, "krentsin", "secret-password"))
                .isInstanceOf(ErrorResponseException.class);
        assertThat(auth.count()).isEqualTo(1);

        TransactionSynchronizationManager.getSynchronizations()
                .forEach(sync -> sync.afterCompletion(TransactionSynchronization.STATUS_ROLLED_BACK));
        assertThat(auth.count()).isZero();
    }

    @Test
    void accessGrantedByEmailGetsTheChosenUsernameAndPassword() {
        UUID account = auth.grantedByEmail("krentsin@college.example", Set.of(Roles.TEACHER));
        teacher.setAccountId(account);
        String token = activeInvite();

        assertThat(service.accept(token, "Krentsin", "secret-password").username()).isEqualTo("krentsin");

        assertThat(auth.user(account)).hasValueSatisfying(user -> {
            assertThat(user.username()).isEqualTo("krentsin");
            assertThat(user.email()).isEqualTo("krentsin@college.example");
            assertThat(user.password()).isEqualTo("secret-password");
            assertThat(user.enabled()).isTrue();
        });
        assertThat(auth.count()).isEqualTo(1);
        assertThat(stored(token).status(NOW)).isEqualTo(InviteStatus.USED);
    }

    @Test
    void aRevokedAccountIsNotEnabledByAnInviteAndTheInviteIsRevoked() {
        UUID account = auth.existingUser("krentsin", "old-password", true);
        auth.revoke(account);
        teacher.setAccountId(account);
        String token = activeInvite();

        assertThatThrownBy(() -> service.accept(token, "krentsin", "secret-password"))
                .isInstanceOfSatisfying(IdentityProblems.AccessRevokedException.class, error -> {
                    assertThat(error.getStatusCode()).isEqualTo(HttpStatus.GONE);
                    assertThat(error.getBody().getProperties()).containsEntry("inviteStatus", InviteStatus.REVOKED);
                    assertThat(error.getBody().getDetail())
                            .isEqualTo("Доступ відкликано. Зверніться до навчальної частини.");
                });
        assertThat(auth.user(account)).hasValueSatisfying(user -> {
            assertThat(user.enabled()).isFalse();
            assertThat(user.password()).isEqualTo("old-password");
        });
        assertThat(stored(token).status(NOW)).isEqualTo(InviteStatus.REVOKED);
    }

    @Test
    void aRevocationRacingTheInviteStillWins() throws NoSuchMethodException {
        UUID account = auth.existingUser("krentsin", "old-password", false);
        teacher.setAccountId(account);
        String token = activeInvite();
        // відкликали після findUser: auth відмовляє в enable (409 account-revoked)
        FakeIdentityProvider racing = new FakeIdentityProvider() {
            @Override
            public Optional<Account> findUser(UUID userId) {
                return auth.findUser(userId);
            }

            @Override
            public void restoreAccess(UUID userId, String password) {
                throw new AccountRevokedException(userId);
            }
        };
        InviteService withRace = new InviteService(invites, teachers, mock(CatalogQueries.class), racing,
                PROPERTIES, new AppProperties(URI.create("http://localhost:5180")), new AccountEmails(racing),
                mock(AccountLinkLocks.class), Clock.fixed(NOW, ZoneId.of("Europe/Kyiv")));

        assertThatThrownBy(() -> withRace.accept(token, "krentsin", "secret-password"))
                .isInstanceOf(IdentityProblems.AccessRevokedException.class);
        assertThat(stored(token).status(NOW)).isEqualTo(InviteStatus.REVOKED);
        // відмова цього типу не відкочує транзакцію: відкликання запрошення зберігається
        Transactional accept = InviteService.class.getMethod("accept", String.class, String.class, String.class)
                .getAnnotation(Transactional.class);
        assertThat(accept.noRollbackFor()).containsExactly(IdentityProblems.AccessRevokedException.class);
    }

    @Test
    void passwordRejectedBySignInServiceExplainsTheRule() {
        auth.rejectPasswords("too-common");
        String token = activeInvite();

        assertThatThrownBy(() -> service.accept(token, "krentsin", "Password1!"))
                .isInstanceOfSatisfying(FieldValidationException.class, error -> assertThat(error.getErrors())
                        .singleElement().satisfies(field -> assertThat(field.toString())
                                .contains("Цей пароль надто поширений. Виберіть інший.")));
        assertThat(stored(token).status(NOW)).isEqualTo(InviteStatus.ACTIVE);
        assertThat(auth.count()).isZero();
        assertThat(InviteService.passwordRejected("too-short")).isEqualTo("Пароль має містити щонайменше 8 символів.");
        assertThat(InviteService.passwordRejected("missing-letter")).isEqualTo("Додайте в пароль хоча б одну літеру.");
        assertThat(InviteService.passwordRejected("missing-digit")).isEqualTo("Додайте в пароль хоча б одну цифру.");
        assertThat(InviteService.passwordRejected("missing-symbol"))
                .isEqualTo("Додайте в пароль хоча б один символ, наприклад - ! _ або №.");
        assertThat(InviteService.passwordRejected("too-long")).contains("64").contains("36");
        assertThat(InviteService.passwordRejected("same-as-username"))
                .isEqualTo("Пароль не може містити ім'я користувача.");
        assertThat(InviteService.passwordRejected("something-new"))
                .isEqualTo("Пароль не відповідає правилам безпеки сервера входу.");
    }

    @Test
    void passwordEqualToUsernameIsRejected() {
        String token = activeInvite();

        assertThatThrownBy(() -> service.accept(token, "krentsin", "KRENTSIN"))
                .isInstanceOf(FieldValidationException.class);
    }

    @Test
    void anAccountWithAnEmailGetsAUsernameDerivedFromItWhenNoneIsGiven() {
        UUID account = auth.grantedByEmail("mykhailo.krentsin+dispatcher@vtc.vn.ua", Set.of(Roles.TEACHER));
        teacher.setAccountId(account);
        String token = activeInvite();

        assertThat(service.inspect(token).email()).isEqualTo("mykhailo.krentsin+dispatcher@vtc.vn.ua");
        assertThat(service.accept(token, null, "secret-password").username())
                .isEqualTo("mykhailo.krentsin.dispatcher");

        assertThat(auth.user(account)).hasValueSatisfying(user -> {
            assertThat(user.username()).isEqualTo("mykhailo.krentsin.dispatcher");
            assertThat(user.password()).isEqualTo("secret-password");
            assertThat(user.enabled()).isTrue();
        });
        assertThat(stored(token).status(NOW)).isEqualTo(InviteStatus.USED);
    }

    @Test
    void aDerivedUsernameThatIsTakenGetsTheNextFreeSuffix() {
        auth.existingUser("krentsin", "other", true);
        auth.existingUser("krentsin-2", "other", true);
        UUID account = auth.grantedByEmail("Krentsin@college.example", Set.of(Roles.TEACHER));
        teacher.setAccountId(account);
        String token = activeInvite();

        assertThat(service.accept(token, "  ", "secret-password").username()).isEqualTo("krentsin-3");
        assertThat(auth.user(account).orElseThrow().username()).isEqualTo("krentsin-3");
    }

    @Test
    void anAccountThatHasAUsernameKeepsItWhenNoneIsGiven() {
        UUID account = auth.existingUser("krentsin", "forgotten", false);
        auth.setEmail(account, "krentsin@college.example");
        teacher.setAccountId(account);
        String token = activeInvite();

        assertThat(service.accept(token, null, "new-password").username()).isEqualTo("krentsin");
        assertThat(auth.user(account).orElseThrow().password()).isEqualTo("new-password");
        assertThat(auth.count()).isEqualTo(1);
    }

    @Test
    void withoutAnEmailTheUsernameIsStillRequired() {
        String token = activeInvite();
        assertThatThrownBy(() -> service.accept(token, null, "secret-password"))
                .isInstanceOfSatisfying(FieldValidationException.class, error -> assertThat(error.getErrors())
                        .singleElement().satisfies(field -> assertThat(field.toString()).contains("username")));
        assertThat(service.inspect(token).email()).isNull();

        // обліковий запис із логіном, але без e-mail: логін людина вводить сама, як і досі (і не дізнається його)
        UUID account = auth.existingUser("krentsin", "forgotten", false);
        teacher.setAccountId(account);
        assertThatThrownBy(() -> service.accept(token, "", "secret-password"))
                .isInstanceOf(FieldValidationException.class)
                .hasMessageNotContaining("krentsin");
        assertThat(auth.user(account).orElseThrow().password()).isEqualTo("forgotten");
        assertThat(stored(token).status(NOW)).isEqualTo(InviteStatus.ACTIVE);
        assertThat(auth.count()).isEqualTo(1);
    }

    @Test
    void anExplicitUsernameStillWinsOverTheEmail() {
        UUID account = auth.grantedByEmail("mykhailo.krentsin@vtc.vn.ua", Set.of(Roles.TEACHER));
        teacher.setAccountId(account);
        String token = activeInvite();

        assertThat(service.accept(token, "Krentsin.M", "secret-password").username()).isEqualTo("krentsin.m");
        assertThat(auth.user(account).orElseThrow().username()).isEqualTo("krentsin.m");
    }

    @Test
    void anInviteDoesNotTellTheAddressOfAnAccountItCannotSetUp() {
        UUID inUse = auth.grantedByEmail("krentsin@college.example", Set.of(Roles.TEACHER));
        auth.linkGoogle(inUse);
        teacher.setAccountId(inUse);
        String token = activeInvite();
        assertThat(service.inspect(token).email()).isNull();

        UUID office = auth.grantedByEmail("zavuch@college.example", Set.of(Roles.ADMIN, Roles.TEACHER));
        teacher.setAccountId(office);
        assertThat(service.inspect(token).email()).isNull();

        UUID granted = auth.grantedByEmail("new@college.example", Set.of(Roles.TEACHER));
        teacher.setAccountId(granted);
        stored(token).markUsed(NOW.minusSeconds(60));
        assertThat(service.inspect(token).email()).isNull();
    }

    @Test
    void anInvitePageStillOpensWhenTheSignInServiceIsDown() {
        teacher.setAccountId(auth.grantedByEmail("krentsin@college.example", Set.of(Roles.TEACHER)));
        String token = activeInvite();
        auth.goDown();

        assertThat(service.inspect(token)).satisfies(info -> {
            assertThat(info.valid()).isTrue();
            assertThat(info.email()).isNull();
        });
    }

    @Test
    void aPasswordLinkOfAnAccountWithAnEmailAsksNoUsername() {
        UUID withUsername = auth.existingUser("zavuch", "old-password", true);
        auth.setEmail(withUsername, "zavuch@college.example");
        String first = passwordLink(withUsername);
        assertThat(service.inspect(first)).satisfies(info -> {
            assertThat(info.username()).isEqualTo("zavuch");
            assertThat(info.email()).isEqualTo("zavuch@college.example");
        });
        assertThat(service.accept(first, null, "new-password").username()).isEqualTo("zavuch");
        assertThat(auth.user(withUsername).orElseThrow().password()).isEqualTo("new-password");
        assertThat(service.inspect(first).email()).as("a used link tells no address").isNull();

        auth.existingUser("boss", "other", true);
        UUID emailOnly = auth.grantedByEmail("Boss+Office@vtc.vn.ua", Set.of(Roles.ADMIN));
        String second = passwordLink(emailOnly);
        assertThat(service.accept(second, "", "new-password").username()).isEqualTo("boss.office");
        assertThat(auth.user(emailOnly).orElseThrow().username()).isEqualTo("boss.office");
    }

    @Test
    void aPasswordLinkWithoutAnEmailStillNeedsTheUsername() {
        UUID account = auth.existingUser("zavuch", "old-password", true);
        String token = passwordLink(account);

        assertThatThrownBy(() -> service.accept(token, null, "new-password"))
                .isInstanceOf(FieldValidationException.class);
        assertThatThrownBy(() -> service.accept(token, "someone", "new-password"))
                .isInstanceOf(ConflictException.class);
        assertThat(service.accept(token, "zavuch", "new-password").username()).isEqualTo("zavuch");
    }

    private String passwordLink(UUID accountId) {
        String token = InviteTokens.newToken();
        Invite link = Invite.forAccount(accountId, InviteTokens.hash(token), NOW.plus(Duration.ofHours(24)), "admin");
        given(invites.lockByTokenHash(InviteTokens.hash(token))).willReturn(Optional.of(link));
        given(invites.findByTokenHash(InviteTokens.hash(token))).willReturn(Optional.of(link));
        return token;
    }

    private void assertGone(String token, InviteStatus status) {
        assertThatThrownBy(() -> service.accept(token, "krentsin", "secret-password"))
                .isInstanceOfSatisfying(ErrorResponseException.class, error -> {
                    assertThat(error.getStatusCode()).isEqualTo(HttpStatus.GONE);
                    assertThat(error.getBody().getProperties()).containsEntry("inviteStatus", status);
                });
    }

    private String activeInvite() {
        return invite(NOW.plus(Duration.ofDays(7)));
    }

    private String invite(Instant expiresAt) {
        String token = InviteTokens.newToken();
        Invite invite = new Invite(teacher.getId(), InviteTokens.hash(token), expiresAt, "admin");
        given(invites.lockByTokenHash(InviteTokens.hash(token))).willReturn(Optional.of(invite));
        given(invites.findByTokenHash(InviteTokens.hash(token))).willReturn(Optional.of(invite));
        return token;
    }

    private Invite stored(String token) {
        return invites.lockByTokenHash(InviteTokens.hash(token)).orElseThrow();
    }
}
