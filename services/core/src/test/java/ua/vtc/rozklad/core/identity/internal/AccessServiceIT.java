package ua.vtc.rozklad.core.identity.internal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;
import static ua.vtc.rozklad.core.catalog.ApiTestSupport.id;

import java.time.Clock;
import java.time.Duration;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import java.util.function.Supplier;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.amqp.core.AmqpAdmin;
import org.springframework.amqp.rabbit.core.RabbitTemplate;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.ErrorResponseException;
import org.springframework.web.context.WebApplicationContext;
import ua.vtc.rozklad.contracts.events.RozkladEvents;
import ua.vtc.rozklad.contracts.events.TeacherAccessRevoked;
import ua.vtc.rozklad.core.catalog.ApiTestSupport;
import ua.vtc.rozklad.core.catalog.CatalogQueries;
import ua.vtc.rozklad.core.catalog.TeacherRepository;
import ua.vtc.rozklad.core.identity.InviteRepository;
import ua.vtc.rozklad.core.identity.InviteStatus;
import ua.vtc.rozklad.core.identity.internal.AccessDtos.AccessDto;
import ua.vtc.rozklad.core.identity.internal.AccessDtos.AccessStatus;
import ua.vtc.rozklad.core.identity.internal.AccessDtos.GrantRequest;
import ua.vtc.rozklad.core.identity.internal.AccessDtos.UpdateRequest;
import ua.vtc.rozklad.core.identity.internal.InviteDtos.InviteKind;
import ua.vtc.rozklad.core.identity.internal.InviteDtos.PasswordLinkDto;
import ua.vtc.rozklad.core.shared.AppProperties;
import ua.vtc.rozklad.core.shared.error.BusinessRuleException;
import ua.vtc.rozklad.core.shared.error.ConflictException;
import ua.vtc.rozklad.core.shared.error.FieldValidationException;
import ua.vtc.rozklad.core.shared.security.CurrentUser;
import ua.vtc.rozklad.core.substitution.fixture.EventProbe;
import ua.vtc.rozklad.core.support.CoreIntegrationTest;
import ua.vtc.rozklad.core.support.TestJwts;

/**
 * «Доступи» against PostgreSQL with an in-memory sign-in service ({@link FakeIdentityProvider}, which keeps the
 * last-admin and revocation rules of {@code auth}): the rules of grants, revocation (D11) and password links.
 */
@CoreIntegrationTest
class AccessServiceIT {

    private static final String PASSWORD = "Long-Enough-Password-1";
    private static final Duration WAIT = Duration.ofSeconds(15);

    @Autowired
    private WebApplicationContext context;

    @Autowired
    private JdbcTemplate jdbc;

    @Autowired
    private TransactionTemplate transaction;

    @Autowired
    private InviteRepository inviteRepository;

    @Autowired
    private TeacherRepository teacherRepository;

    @Autowired
    private CatalogQueries catalog;

    @Autowired
    private AppProperties appProperties;

    @Autowired
    private Clock clock;

    @Autowired
    private ApplicationEventPublisher events;

    @Autowired
    private AmqpAdmin amqpAdmin;

    @Autowired
    private RabbitTemplate rabbitTemplate;

    private final FakeIdentityProvider auth = new FakeIdentityProvider();
    private AccessService access;
    private InviteService invites;
    private CurrentUser admin;
    private UUID teacher;

    @BeforeEach
    void setUp() throws Exception {
        MockMvc mvc = ApiTestSupport.mockMvc(context);
        invites = new InviteService(inviteRepository, teacherRepository, catalog, auth,
                new IdentityProperties(Duration.ofDays(7), Duration.ofHours(24)), appProperties,
                new AccountEmails(auth), new AccountLinkLocks(jdbc), clock);
        access = new AccessService(auth, teacherRepository, invites, new AccountLinkLocks(jdbc),
                new AccountEmails(auth), events, clock);
        admin = new CurrentUser(auth.usableAdmin("admin"), "admin", Set.of("ADMIN"));
        teacher = id(mvc.perform(post("/api/admin/teachers").with(TestJwts.admin())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"lastName\":\"Кренцін\",\"firstName\":\"Микола\",\"middleName\":\"Дмитрович\"}"))
                .andExpect(status().isCreated()).andReturn());
    }

    @AfterEach
    void cleanUp() {
        ApiTestSupport.cleanDatabase(jdbc);
    }

    @Test
    void aTeacherGrantCreatesAnAccountWithoutAPasswordAndLinksTheTeacher() {
        AccessDto granted = tx(() -> access.grant(teacherGrant("Krentsin@VTC.vn.ua"), "admin"));

        assertThat(granted.email()).isEqualTo("krentsin@vtc.vn.ua");
        assertThat(granted.username()).isNull();
        assertThat(granted.displayName()).isEqualTo("Кренцін Микола Дмитрович");
        assertThat(granted.roles()).containsExactly("TEACHER");
        assertThat(granted.status()).isEqualTo(AccessStatus.ACTIVE);
        assertThat(granted.hasPassword()).isFalse();
        assertThat(granted.teacher().id()).isEqualTo(teacher);
        assertThat(teacherRepository.findById(teacher).orElseThrow().getAccountId()).isEqualTo(granted.id());
        assertThat(access.list("кренцін", null, null)).extracting(AccessDto::id).containsExactly(granted.id());
        assertThat(access.list(null, "ADMIN", null)).extracting(AccessDto::username).containsExactly("admin");
        assertThat(access.list(null, null, AccessStatus.REVOKED)).isEmpty();
    }

    /** «Є», «І», «Ї» and «Ґ» are after «Я» in code points; the list follows the Ukrainian alphabet. */
    @Test
    void theListFollowsTheUkrainianAlphabet() {
        for (String name : List.of("Ярошенко Олена", "Єлісєєва Ірина", "Зубко Петро", "Іваненко Ігор",
                "доступтест Анна", "Ґудзь Марта", "Їжакевич Ольга", "Закушняк Дмитро")) {
            auth.setDisplayName(auth.grantedByEmail(name.split(" ")[0] + "@vtc.vn.ua", Set.of("TEACHER")), name);
        }

        assertThat(access.list(null, "TEACHER", null)).extracting(AccessDto::displayName).containsExactly(
                "Ґудзь Марта", "доступтест Анна", "Єлісєєва Ірина", "Закушняк Дмитро", "Зубко Петро",
                "Іваненко Ігор", "Їжакевич Ольга", "Ярошенко Олена");
    }

    @Test
    void theTeacherRoleAndATeacherComeTogether() {
        assertThatThrownBy(() -> tx(() -> access.grant(new GrantRequest("x@vtc.vn.ua", null, Set.of("TEACHER"), null),
                "admin"))).isInstanceOf(FieldValidationException.class);
        assertThatThrownBy(() -> tx(() -> access.grant(new GrantRequest("x@vtc.vn.ua", "X", Set.of("ADMIN"), teacher),
                "admin"))).isInstanceOf(BusinessRuleException.class)
                .extracting("code").isEqualTo("TEACHER_ROLE_REQUIRED");
        assertThatThrownBy(() -> tx(() -> access.grant(new GrantRequest("x@vtc.vn.ua", null, Set.of("ADMIN"), null),
                "admin"))).isInstanceOf(FieldValidationException.class);
        assertThat(auth.count()).isEqualTo(1);
    }

    @Test
    void anInactiveOrAlreadyLinkedTeacherIsRefused() {
        tx(() -> access.grant(teacherGrant("first@vtc.vn.ua"), "admin"));

        assertConflict(() -> tx(() -> access.grant(teacherGrant("second@vtc.vn.ua"), "admin")),
                "TEACHER_ALREADY_LINKED");
        jdbc.update("UPDATE teacher SET account_id = NULL, active = false WHERE id = ?", teacher);
        assertThatThrownBy(() -> tx(() -> access.grant(teacherGrant("third@vtc.vn.ua"), "admin")))
                .isInstanceOf(BusinessRuleException.class).extracting("code").isEqualTo("TEACHER_INACTIVE");
    }

    @Test
    void anAddressWithAccessCannotBeGrantedTwice() {
        auth.grantedByEmail("taken@vtc.vn.ua", Set.of("TEACHER"));

        assertConflict(() -> tx(() -> access.grant(new GrantRequest("taken@vtc.vn.ua", "Хтось", Set.of("ADMIN"),
                null), "admin")), "EMAIL_TAKEN");
    }

    @Test
    void aFailedTransactionDeletesTheNewAccountAgain() {
        jdbc.update("UPDATE teacher SET account_id = ? WHERE id = ?", UUID.randomUUID(), teacher);
        int before = auth.count();

        // вчитель уже прив'язаний: правило спрацьовує до створення; відкат після створення — нижче
        assertConflict(() -> tx(() -> access.grant(teacherGrant("late@vtc.vn.ua"), "admin")),
                "TEACHER_ALREADY_LINKED");
        jdbc.update("UPDATE teacher SET account_id = NULL WHERE id = ?", teacher);
        assertThatThrownBy(() -> transaction.executeWithoutResult(status -> {
            access.grant(teacherGrant("late@vtc.vn.ua"), "admin");
            throw new IllegalStateException("commit fails");
        })).hasMessage("commit fails");

        assertThat(auth.count()).isEqualTo(before);
        assertThat(teacherRepository.findById(teacher).orElseThrow().getAccountId()).isNull();
    }

    @Test
    void theLastUsableAdminCannotLoseAccessOrTheRole() {
        UUID other = tx(() -> access.grant(new GrantRequest("boss@vtc.vn.ua", "Директор", Set.of("ADMIN"), null),
                "admin")).id();
        CurrentUser otherAdmin = new CurrentUser(other, "boss@vtc.vn.ua", Set.of("ADMIN"));

        // друге «адмінство» без пароля й Google не рахується: admin — останній, хто може увійти
        assertConflict(() -> tx(() -> access.revoke(admin.id(), otherAdmin)), "LAST_ADMIN");
        assertConflict(() -> tx(() -> access.update(admin.id(), new UpdateRequest(Set.of("TEACHER"), null, teacher),
                "admin")), "LAST_ADMIN");
        auth.linkGoogle(other);
        assertThat(tx(() -> access.revoke(admin.id(), otherAdmin)).status()).isEqualTo(AccessStatus.REVOKED);
    }

    @Test
    void nobodyRevokesTheirOwnAccess() {
        assertThatThrownBy(() -> tx(() -> access.revoke(admin.id(), admin)))
                .isInstanceOf(BusinessRuleException.class).extracting("code").isEqualTo("SELF_REVOKE");
    }

    @Test
    void revokingRevokesOpenInvitesAndPasswordLinksAndOnlyRestoreBringsAccessBack() {
        AccessDto granted = tx(() -> access.grant(teacherGrant("krentsin@vtc.vn.ua"), "admin"));
        String invite = token(tx(() -> invites.create(teacher, "admin")).url());
        String link = token(tx(() -> access.passwordLink(granted.id(), "admin")).url());

        AccessDto revoked = tx(() -> access.revoke(granted.id(), admin));

        assertThat(revoked.status()).isEqualTo(AccessStatus.REVOKED);
        assertThat(revoked.teacher().id()).as("the teacher link stays").isEqualTo(teacher);
        assertThat(invites.inspect(invite).status()).isEqualTo(InviteStatus.REVOKED);
        assertThat(invites.inspect(link).status()).isEqualTo(InviteStatus.REVOKED);
        // старе запрошення відповідає саме «Доступ відкликано», а не «надіслали новіше»
        assertThatThrownBy(() -> tx(() -> invites.accept(invite, "krentsin", PASSWORD)))
                .isInstanceOf(ErrorResponseException.class)
                .satisfies(e -> assertThat(((ErrorResponseException) e).getBody().getDetail())
                        .isEqualTo("Доступ відкликано. Зверніться до навчальної частини."));
        assertConflict(() -> tx(() -> access.passwordLink(granted.id(), "admin")), "ACCOUNT_REVOKED");

        // нове запрошення не повертає доступ: 410 «Доступ відкликано», запрошення відкликано
        String fresh = token(tx(() -> invites.create(teacher, "admin")).url());
        assertGone(() -> tx(() -> invites.accept(fresh, "krentsin", PASSWORD)));
        assertThat(auth.user(granted.id()).orElseThrow().enabled()).isFalse();

        assertThat(tx(() -> access.restore(granted.id(), "admin")).status()).isEqualTo(AccessStatus.ACTIVE);
    }

    /** Telegram is bound to the teacher, not to the account: notification has to hear that the access is gone. */
    @Test
    void onlyARevokedAccessOfATeacherIsAnnounced() {
        EventProbe probe = EventProbe.listen(amqpAdmin, rabbitTemplate, RozkladEvents.TEACHER_ACCESS_REVOKED);
        AccessDto dispatcher = tx(() -> access.grant(new GrantRequest("office@vtc.vn.ua", "Навчальна частина",
                Set.of("DISPATCHER"), null), "admin"));
        AccessDto granted = tx(() -> access.grant(teacherGrant("krentsin@vtc.vn.ua"), "admin"));

        tx(() -> access.revoke(dispatcher.id(), admin));
        tx(() -> access.revoke(granted.id(), admin));
        tx(() -> access.restore(granted.id(), "admin"));

        assertThat(probe.await(TeacherAccessRevoked.class, event -> true, 1, WAIT))
                .extracting(TeacherAccessRevoked::teacherId).containsExactly(teacher);
        assertThat(probe.await(TeacherAccessRevoked.class, event -> true, 1, Duration.ofSeconds(1)))
                .as("neither the dispatcher nor the restored access").isEmpty();
    }

    /** {@code auth} commits on its own: a revocation it made is finished in core, whatever became of its answer. */
    @Test
    void aRevocationWhoseAnswerWasLostIsFinished() {
        EventProbe probe = EventProbe.listen(amqpAdmin, rabbitTemplate, RozkladEvents.TEACHER_ACCESS_REVOKED);
        AccessDto granted = tx(() -> access.grant(teacherGrant("krentsin@vtc.vn.ua"), "admin"));
        String invite = token(tx(() -> invites.create(teacher, "admin")).url());
        String link = token(tx(() -> access.passwordLink(granted.id(), "admin")).url());
        auth.failAfterNextChange();

        AccessDto revoked = tx(() -> access.revoke(granted.id(), admin));

        assertThat(revoked.status()).isEqualTo(AccessStatus.REVOKED);
        assertThat(invites.inspect(invite).status()).isEqualTo(InviteStatus.REVOKED);
        assertThat(invites.inspect(link).status()).isEqualTo(InviteStatus.REVOKED);
        assertThat(probe.await(TeacherAccessRevoked.class, event -> true, 1, WAIT))
                .extracting(TeacherAccessRevoked::teacherId).containsExactly(teacher);
    }

    @Test
    void aRevocationIsNotUndoneWhenTheAccountCannotBeReadAfterIt() {
        EventProbe probe = EventProbe.listen(amqpAdmin, rabbitTemplate, RozkladEvents.TEACHER_ACCESS_REVOKED);
        AccessDto granted = tx(() -> access.grant(teacherGrant("krentsin@vtc.vn.ua"), "admin"));
        String link = token(tx(() -> access.passwordLink(granted.id(), "admin")).url());
        auth.goDownAfterNextChange();

        AccessDto revoked = tx(() -> access.revoke(granted.id(), admin));

        auth.comeBack();
        assertThat(revoked.status()).isEqualTo(AccessStatus.REVOKED);
        assertThat(revoked.email()).isEqualTo("krentsin@vtc.vn.ua");
        assertThat(revoked.teacher().id()).isEqualTo(teacher);
        assertThat(invites.inspect(link).status()).isEqualTo(InviteStatus.REVOKED);
        assertThat(probe.await(TeacherAccessRevoked.class, event -> true, 1, WAIT)).hasSize(1);
    }

    @Test
    void aRevocationThatDidNotReachTheSignInServiceChangesNothing() {
        AccessDto granted = tx(() -> access.grant(teacherGrant("krentsin@vtc.vn.ua"), "admin"));
        String link = token(tx(() -> access.passwordLink(granted.id(), "admin")).url());
        auth.failNextChange();

        assertUnavailable(() -> tx(() -> access.revoke(granted.id(), admin)));

        assertThat(auth.user(granted.id()).orElseThrow().enabled()).isTrue();
        assertThat(invites.inspect(link).status()).isEqualTo(InviteStatus.ACTIVE);
    }

    @Test
    void aRefusedRevocationAnnouncesNothing() {
        EventProbe probe = EventProbe.listen(amqpAdmin, rabbitTemplate, RozkladEvents.TEACHER_ACCESS_REVOKED);
        AccessDto granted = tx(() -> access.grant(teacherGrant("krentsin@vtc.vn.ua"), "admin"));
        CurrentUser himself = new CurrentUser(granted.id(), "krentsin", Set.of("ADMIN"));

        assertThatThrownBy(() -> tx(() -> access.revoke(granted.id(), himself)))
                .isInstanceOf(BusinessRuleException.class);

        assertThat(probe.await(TeacherAccessRevoked.class, event -> true, 1, Duration.ofSeconds(1))).isEmpty();
    }

    @Test
    void aPasswordLinkGivesAnAccountWithoutAUsernameItsChoiceAndAPassword() {
        AccessDto granted = tx(() -> access.grant(teacherGrant("krentsin@vtc.vn.ua"), "admin"));
        PasswordLinkDto older = tx(() -> access.passwordLink(granted.id(), "admin"));
        PasswordLinkDto link = tx(() -> access.passwordLink(granted.id(), "admin"));

        assertThat(link.url()).startsWith("http://localhost:5180/password/");
        assertThat(invites.inspect(token(older.url())).status()).as("a newer link revokes the older")
                .isEqualTo(InviteStatus.REVOKED);
        var info = invites.inspect(token(link.url()));
        assertThat(info.kind()).isEqualTo(InviteKind.PASSWORD);
        assertThat(info.valid()).isTrue();
        assertThat(info.teacherName()).isEqualTo("Кренцін Микола Дмитрович");
        assertThat(info.username()).isNull();

        tx(() -> invites.accept(token(link.url()), "Krentsin", PASSWORD));

        var account = auth.user(granted.id()).orElseThrow();
        assertThat(account.username()).isEqualTo("krentsin");
        assertThat(account.password()).isEqualTo(PASSWORD);
        assertThat(invites.inspect(token(link.url())).status()).isEqualTo(InviteStatus.USED);
        assertThat(invites.list(null)).as("password links are not teacher invites").isEmpty();
    }

    @Test
    void aPasswordLinkKeepsAnExistingUsername() {
        UUID account = auth.existingUser("nepyivoda", "Old-Password-2026", true);
        String link = token(tx(() -> access.passwordLink(account, "admin")).url());
        assertThat(invites.inspect(link).username()).isEqualTo("nepyivoda");

        assertThatThrownBy(() -> tx(() -> invites.accept(link, "someone", PASSWORD)))
                .isInstanceOf(ConflictException.class).hasMessageContaining("nepyivoda");
        tx(() -> invites.accept(link, "nepyivoda", PASSWORD));

        assertThat(auth.user(account).orElseThrow().password()).isEqualTo(PASSWORD);
    }

    @Test
    void anAccountRevokedAfterTheLinkWasMadeIsNotReEnabledByIt() {
        AccessDto granted = tx(() -> access.grant(new GrantRequest("boss@vtc.vn.ua", "Директор", Set.of("ADMIN"),
                null), "admin"));
        String link = token(tx(() -> access.passwordLink(granted.id(), "admin")).url());
        auth.revoke(granted.id());

        assertGone(() -> tx(() -> invites.accept(link, "boss", PASSWORD)));

        assertThat(auth.user(granted.id()).orElseThrow().enabled()).isFalse();
        assertThat(invites.inspect(link).status()).isEqualTo(InviteStatus.REVOKED);
    }

    /** The link and the invite went to the wrong address: correcting it must close them, not only show the new one. */
    @Test
    void correctingTheAddressRevokesTheOpenPasswordLinkAndInvite() {
        AccessDto granted = tx(() -> access.grant(teacherGrant("strangers@vtc.vn.ua"), "admin"));
        String link = token(tx(() -> access.passwordLink(granted.id(), "admin")).url());
        String invite = token(tx(() -> invites.create(teacher, "admin")).url());

        tx(() -> access.update(granted.id(), new UpdateRequest(null, "Кренцін М. Д.", null, null), "admin"));
        assertThat(invites.inspect(link).status()).as("another edit keeps the link").isEqualTo(InviteStatus.ACTIVE);
        assertThat(invites.inspect(invite).status()).isEqualTo(InviteStatus.ACTIVE);

        tx(() -> access.update(granted.id(), new UpdateRequest(null, null, null, "krentsin@vtc.vn.ua"), "admin"));

        assertThat(invites.inspect(link).status()).isEqualTo(InviteStatus.REVOKED);
        assertThat(invites.inspect(invite).status()).isEqualTo(InviteStatus.REVOKED);
        assertGone(() -> tx(() -> invites.accept(link, "stranger", PASSWORD)));
        assertGone(() -> tx(() -> invites.accept(invite, "stranger", PASSWORD)));
        assertThat(auth.user(granted.id()).orElseThrow().password()).isNull();
        String corrected = token(tx(() -> access.passwordLink(granted.id(), "admin")).url());
        tx(() -> invites.accept(corrected, "krentsin", PASSWORD));
        assertThat(auth.user(granted.id()).orElseThrow().username()).isEqualTo("krentsin");
    }

    @Test
    void aRefusedAddressKeepsThePasswordLink() {
        AccessDto granted = tx(() -> access.grant(teacherGrant("krentsin@vtc.vn.ua"), "admin"));
        String link = token(tx(() -> access.passwordLink(granted.id(), "admin")).url());
        auth.grantedByEmail("taken@vtc.vn.ua", Set.of("TEACHER"));

        assertConflict(() -> tx(() -> access.update(granted.id(), new UpdateRequest(null, null, null,
                "taken@vtc.vn.ua"), "admin")), "EMAIL_TAKEN");

        assertThat(invites.inspect(link).status()).isEqualTo(InviteStatus.ACTIVE);
    }

    /** A new invite may correct the address as well ({@code POST /api/admin/invites} with an e-mail). */
    @Test
    void anInviteWithACorrectedAddressRevokesTheOpenPasswordLink() {
        AccessDto granted = tx(() -> access.grant(teacherGrant("strangers@vtc.vn.ua"), "admin"));
        String link = token(tx(() -> access.passwordLink(granted.id(), "admin")).url());

        tx(() -> invites.create(teacher, "krentsin@vtc.vn.ua", "admin"));

        assertThat(invites.inspect(link).status()).isEqualTo(InviteStatus.REVOKED);
    }

    /** Once the address is saved a retry changes nothing, so the links to the old one are closed at once or never. */
    @Test
    void anAddressSavedWithoutAnAnswerStillClosesTheLinksToTheOldOne() {
        AccessDto granted = tx(() -> access.grant(teacherGrant("strangers@vtc.vn.ua"), "admin"));
        String link = token(tx(() -> access.passwordLink(granted.id(), "admin")).url());
        String invite = token(tx(() -> invites.create(teacher, "admin")).url());
        auth.failAfterNextChange();

        AccessDto changed = tx(() -> access.update(granted.id(), new UpdateRequest(null, null, null,
                "other@vtc.vn.ua"), "admin"));

        assertThat(changed.email()).isEqualTo("other@vtc.vn.ua");
        assertThat(invites.inspect(link).status()).isEqualTo(InviteStatus.REVOKED);
        assertThat(invites.inspect(invite).status()).isEqualTo(InviteStatus.REVOKED);

        String second = token(tx(() -> access.passwordLink(granted.id(), "admin")).url());
        auth.goDownAfterNextChange();
        assertThat(tx(() -> access.update(granted.id(), new UpdateRequest(null, "Кренцін М. Д.", null,
                "third@vtc.vn.ua"), "admin"))).satisfies(saved -> {
                    assertThat(saved.email()).isEqualTo("third@vtc.vn.ua");
                    assertThat(saved.displayName()).isEqualTo("Кренцін М. Д.");
                    assertThat(saved.roles()).containsExactly("TEACHER");
                });
        auth.comeBack();
        assertThat(invites.inspect(second).status()).isEqualTo(InviteStatus.REVOKED);

        String third = token(tx(() -> access.passwordLink(granted.id(), "admin")).url());
        auth.failAfterNextChange();
        tx(() -> invites.create(teacher, "krentsin@vtc.vn.ua", "admin"));
        assertThat(invites.inspect(third).status()).as("the address corrected in an invite")
                .isEqualTo(InviteStatus.REVOKED);
    }

    @Test
    void anAddressThatWasNotSavedKeepsTheLinks() {
        AccessDto granted = tx(() -> access.grant(teacherGrant("krentsin@vtc.vn.ua"), "admin"));
        String link = token(tx(() -> access.passwordLink(granted.id(), "admin")).url());

        auth.failNextChange();
        assertUnavailable(() -> tx(() -> access.update(granted.id(), new UpdateRequest(null, null, null,
                "other@vtc.vn.ua"), "admin")));
        auth.failNextChange();
        assertUnavailable(() -> tx(() -> invites.create(teacher, "other@vtc.vn.ua", "admin")));

        assertThat(auth.user(granted.id()).orElseThrow().email()).isEqualTo("krentsin@vtc.vn.ua");
        assertThat(invites.inspect(link).status()).isEqualTo(InviteStatus.ACTIVE);
    }

    @Test
    void updateChangesRolesNameAndRelinksTheTeacher() {
        AccessDto granted = tx(() -> access.grant(new GrantRequest("boss@vtc.vn.ua", "Директор", Set.of("ADMIN"),
                null), "admin"));

        AccessDto changed = tx(() -> access.update(granted.id(),
                new UpdateRequest(Set.of("ADMIN", "TEACHER"), "Кренцін М. Д.", teacher), "admin"));

        assertThat(changed.roles()).containsExactly("ADMIN", "TEACHER");
        assertThat(changed.displayName()).isEqualTo("Кренцін М. Д.");
        assertThat(changed.teacher().id()).isEqualTo(teacher);
        AccessDto unlinked = tx(() -> access.update(granted.id(), new UpdateRequest(Set.of("ADMIN"), null, null),
                "admin"));
        assertThat(unlinked.teacher()).isNull();
        assertThat(teacherRepository.findById(teacher).orElseThrow().getAccountId()).isNull();
    }

    @Test
    void aDispatcherIsGrantedAndMayAlsoTeach() {
        AccessDto granted = tx(() -> access.grant(new GrantRequest("dispatcher@vtc.vn.ua", "Диспетчерська",
                Set.of("DISPATCHER"), null), "admin"));

        assertThat(granted.roles()).containsExactly("DISPATCHER");
        assertThat(granted.teacher()).isNull();
        assertThat(access.list(null, "DISPATCHER", null)).extracting(AccessDto::id).containsExactly(granted.id());

        // одна людина — і диспетчер, і викладач: панель диспетчера плюс власний кабінет
        AccessDto teaching = tx(() -> access.update(granted.id(),
                new UpdateRequest(Set.of("DISPATCHER", "TEACHER"), null, teacher), "admin"));
        assertThat(teaching.roles()).containsExactly("DISPATCHER", "TEACHER");
        assertThat(teaching.teacher().id()).isEqualTo(teacher);
        assertThat(teacherRepository.findById(teacher).orElseThrow().getAccountId()).isEqualTo(granted.id());
    }

    @Test
    void aDispatcherWithoutTheTeacherRoleCannotBeLinkedToATeacher() {
        assertThatThrownBy(() -> tx(() -> access.grant(new GrantRequest("d@vtc.vn.ua", "Д", Set.of("DISPATCHER"),
                teacher), "admin"))).isInstanceOf(BusinessRuleException.class)
                .extracting("code").isEqualTo("TEACHER_ROLE_REQUIRED");
        AccessDto granted = tx(() -> access.grant(new GrantRequest("dispatcher@vtc.vn.ua", "Диспетчерська",
                Set.of("DISPATCHER"), null), "admin"));
        assertThatThrownBy(() -> tx(() -> access.update(granted.id(),
                new UpdateRequest(Set.of("DISPATCHER"), null, teacher), "admin")))
                .isInstanceOf(BusinessRuleException.class).extracting("code").isEqualTo("TEACHER_ROLE_REQUIRED");
        assertThat(teacherRepository.findById(teacher).orElseThrow().getAccountId()).isNull();
    }

    @Test
    void theLastAdminCannotBeTurnedIntoADispatcher() {
        // диспетчер, що може увійти, не рахується адміністратором
        UUID dispatcher = auth.existingUser("dyspetcher", PASSWORD, true);
        auth.grantRole(dispatcher, "DISPATCHER");

        assertConflict(() -> tx(() -> access.update(admin.id(), new UpdateRequest(Set.of("DISPATCHER"), null, null),
                "admin")), "LAST_ADMIN");
        assertThat(auth.user(admin.id()).orElseThrow().roles()).containsExactly("ADMIN");
    }

    @Test
    void anUnreachableSignInServiceIs503() {
        auth.goDown();

        assertThatThrownBy(() -> access.list(null, null, null)).isInstanceOf(ErrorResponseException.class)
                .extracting(e -> ((ErrorResponseException) e).getStatusCode()).isEqualTo(HttpStatus.SERVICE_UNAVAILABLE);
        assertThatThrownBy(() -> tx(() -> access.grant(new GrantRequest("x@vtc.vn.ua", "X", Set.of("ADMIN"), null),
                "admin"))).isInstanceOf(ErrorResponseException.class);
    }

    @Test
    void anInviteWithAnEmailGivesTheTeacherAnAccountThatGetsLettersAndTheInviteCompletesIt() {
        var created = tx(() -> invites.create(teacher, " Krentsin@VTC.vn.ua ", "admin"));
        assertThat(created.email()).isEqualTo("krentsin@vtc.vn.ua");
        UUID accountId = teacherRepository.findById(teacher).orElseThrow().getAccountId();
        assertThat(accountId).as("linked before the invite is used").isNotNull();
        assertThat(auth.user(accountId).orElseThrow().email()).isEqualTo("krentsin@vtc.vn.ua");
        assertThat(auth.user(accountId).orElseThrow().password()).isNull();

        tx(() -> invites.accept(token(created.url()), "krentsin", PASSWORD));

        var account = auth.user(accountId).orElseThrow();
        assertThat(account.username()).isEqualTo("krentsin");
        assertThat(account.email()).as("the address stays").isEqualTo("krentsin@vtc.vn.ua");
        assertThat(account.roles()).contains("TEACHER");
        assertThat(auth.count()).as("one account, not a second one").isEqualTo(2);
    }

    @Test
    void anInviteWithAnEmailUpdatesAnAccountNotYetInUseAndRefusesATakenAddress() {
        assertThat(tx(() -> invites.create(teacher, "first@vtc.vn.ua", "admin")).email()).isEqualTo("first@vtc.vn.ua");
        UUID accountId = teacherRepository.findById(teacher).orElseThrow().getAccountId();
        assertThat(auth.user(accountId).orElseThrow().email()).isEqualTo("first@vtc.vn.ua");

        // the account has no password yet: a new invite may still correct its address
        assertThat(tx(() -> invites.create(teacher, "krentsin@vtc.vn.ua", "admin")).email())
                .isEqualTo("krentsin@vtc.vn.ua");
        assertThat(auth.user(accountId).orElseThrow().email()).isEqualTo("krentsin@vtc.vn.ua");

        auth.grantedByEmail("dispatcher@vtc.vn.ua", Set.of("ADMIN"));
        assertConflict(() -> tx(() -> invites.create(teacher, "dispatcher@vtc.vn.ua", "admin")), "EMAIL_TAKEN");

        // once the teacher signs in with it, invites leave the account alone («Доступи» changes the address)
        String invite = token(tx(() -> invites.create(teacher, "admin")).url());
        tx(() -> invites.accept(invite, "krentsin", PASSWORD));
        assertThatThrownBy(() -> tx(() -> invites.create(teacher, "other@vtc.vn.ua", "admin")))
                .isInstanceOf(BusinessRuleException.class).extracting("code").isEqualTo("TEACHER_HAS_ACCOUNT");
        assertThat(auth.user(accountId).orElseThrow().email()).isEqualTo("krentsin@vtc.vn.ua");
    }

    @Test
    void anAdminSetsTheEmailOfAnAccountButNotOverGoogle() {
        String invite = token(tx(() -> invites.create(teacher, "admin")).url());
        tx(() -> invites.accept(invite, "krentsin", PASSWORD));
        UUID accountId = teacherRepository.findById(teacher).orElseThrow().getAccountId();

        AccessDto changed = tx(() -> access.update(accountId,
                new UpdateRequest(null, null, null, "Krentsin@vtc.vn.ua"), "admin"));
        assertThat(changed.email()).isEqualTo("krentsin@vtc.vn.ua");
        assertThat(changed.teacher().id()).as("the link stays").isEqualTo(teacher);

        assertThatThrownBy(() -> tx(() -> access.update(accountId, new UpdateRequest(null, null, null, "  "),
                "admin"))).isInstanceOf(FieldValidationException.class);
        UUID other = auth.grantedByEmail("other@vtc.vn.ua", Set.of("ADMIN"));
        assertConflict(() -> tx(() -> access.update(accountId, new UpdateRequest(null, null, null,
                "other@vtc.vn.ua"), "admin")), "EMAIL_TAKEN");

        auth.linkGoogle(other);
        assertConflict(() -> tx(() -> access.update(other, new UpdateRequest(null, null, null, "new@vtc.vn.ua"),
                "admin")), "EMAIL_FROM_GOOGLE");
    }

    @Test
    void aRefusedRoleChangeLeavesTheEmailAndTheNameAsTheyWere() {
        String nameBefore = auth.user(admin.id()).orElseThrow().displayName();

        assertConflict(() -> tx(() -> access.update(admin.id(), new UpdateRequest(Set.of("TEACHER"), "Нове ім'я",
                teacher, "new@vtc.vn.ua"), "admin")), "LAST_ADMIN");

        var account = auth.user(admin.id()).orElseThrow();
        assertThat(account.email()).as("the address is not changed by a refused PATCH").isNull();
        assertThat(account.displayName()).isEqualTo(nameBefore);
        assertThat(account.roles()).containsExactly("ADMIN");
        assertThat(teacherRepository.findById(teacher).orElseThrow().getAccountId()).isNull();
    }

    @Test
    void aTakenAddressLeavesTheRolesAndTheNameAsTheyWere() {
        UUID accountId = tx(() -> access.grant(new GrantRequest("zavuch@vtc.vn.ua", "Завуч", Set.of("ADMIN"), null),
                "admin")).id();
        auth.grantedByEmail("other@vtc.vn.ua", Set.of("TEACHER"));

        assertConflict(() -> tx(() -> access.update(accountId, new UpdateRequest(Set.of("ADMIN", "TEACHER"),
                "Завуч Ж.", teacher, "other@vtc.vn.ua"), "admin")), "EMAIL_TAKEN");

        var account = auth.user(accountId).orElseThrow();
        assertThat(account.email()).isEqualTo("zavuch@vtc.vn.ua");
        assertThat(account.displayName()).isEqualTo("Завуч");
        assertThat(account.roles()).containsExactly("ADMIN");
        assertThat(teacherRepository.findById(teacher).orElseThrow().getAccountId()).isNull();
    }

    private GrantRequest teacherGrant(String email) {
        return new GrantRequest(email, null, Set.of("TEACHER"), teacher);
    }

    private <T> T tx(Supplier<T> work) {
        return transaction.execute(status -> work.get());
    }

    private static String token(String url) {
        return url.substring(url.lastIndexOf('/') + 1);
    }

    private static void assertConflict(Runnable call, String code) {
        assertThatThrownBy(call::run).isInstanceOf(ErrorResponseException.class).satisfies(e -> {
            var problem = ((ErrorResponseException) e).getBody();
            assertThat(problem.getStatus()).isEqualTo(409);
            assertThat(problem.getProperties()).containsEntry("code", code);
        });
    }

    private static void assertUnavailable(Runnable call) {
        assertThatThrownBy(call::run).isInstanceOf(ErrorResponseException.class).extracting(
                e -> ((ErrorResponseException) e).getStatusCode()).isEqualTo(HttpStatus.SERVICE_UNAVAILABLE);
    }

    private static void assertGone(Runnable call) {
        assertThatThrownBy(call::run).isInstanceOf(ErrorResponseException.class)
                .satisfies(e -> assertThat(((ErrorResponseException) e).getStatusCode().value()).isEqualTo(410));
    }
}
