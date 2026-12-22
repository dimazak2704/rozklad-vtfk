package ua.vtc.rozklad.core.identity.internal;

import java.time.Clock;
import java.time.Instant;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.function.Supplier;
import java.util.stream.Collectors;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.web.util.UriComponentsBuilder;
import ua.vtc.rozklad.core.catalog.CatalogQueries;
import ua.vtc.rozklad.core.catalog.Teacher;
import ua.vtc.rozklad.core.catalog.TeacherNames;
import ua.vtc.rozklad.core.catalog.TeacherRef;
import ua.vtc.rozklad.core.catalog.TeacherRepository;
import ua.vtc.rozklad.core.identity.Invite;
import ua.vtc.rozklad.core.identity.InviteRepository;
import ua.vtc.rozklad.core.identity.InviteStatus;
import ua.vtc.rozklad.core.identity.internal.IdentityProvider.Account;
import ua.vtc.rozklad.core.identity.internal.IdentityProvider.AccountNotFoundException;
import ua.vtc.rozklad.core.identity.internal.IdentityProvider.AccountRevokedException;
import ua.vtc.rozklad.core.identity.internal.IdentityProvider.IdentityProviderException;
import ua.vtc.rozklad.core.identity.internal.IdentityProvider.NewAccount;
import ua.vtc.rozklad.core.identity.internal.IdentityProvider.PasswordRejectedException;
import ua.vtc.rozklad.core.identity.internal.IdentityProvider.UsernameTakenException;
import ua.vtc.rozklad.core.identity.internal.InviteDtos.AcceptedInviteDto;
import ua.vtc.rozklad.core.identity.internal.InviteDtos.InviteCreatedDto;
import ua.vtc.rozklad.core.identity.internal.InviteDtos.InviteDto;
import ua.vtc.rozklad.core.identity.internal.InviteDtos.InviteInfoDto;
import ua.vtc.rozklad.core.identity.internal.InviteDtos.InviteKind;
import ua.vtc.rozklad.core.identity.internal.InviteDtos.PasswordLinkDto;
import ua.vtc.rozklad.core.shared.AppProperties;
import ua.vtc.rozklad.core.shared.error.BusinessRuleException;
import ua.vtc.rozklad.core.shared.error.ConflictException;
import ua.vtc.rozklad.core.shared.error.FieldErrors;
import ua.vtc.rozklad.core.shared.error.FieldValidationException;
import ua.vtc.rozklad.core.shared.error.NotFoundException;
import ua.vtc.rozklad.core.shared.security.Roles;
import ua.vtc.rozklad.core.shared.time.StandClock;

/**
 * Registration by invite (ARCHITECTURE §6). The admin creates an invite for a teacher and gets a
 * one-time link; the teacher opens it, picks a username and password, and the account is created
 * in the sign-in service {@code auth} with the role TEACHER and linked to the teacher. A new invite
 * revokes the teacher's older ones, and using one revokes the rest, so only the latest link ever
 * works. A teacher who already has an account gets access back (enabled, new password) under the same
 * username; an account granted by e-mail without a username gets the chosen one. A revoked account
 * (DESIGN D11) is never re-enabled by an invite: the invite is revoked and the answer is 410. An office account
 * (role ADMIN or DISPATCHER) is never changed by an invite (422 {@code INVITE_NOT_FOR_ADMIN}): only a password link
 * does that.
 * Nor is an account the teacher already signs in with (422 {@code TEACHER_HAS_ACCOUNT}, at creation and at
 * acceptance) or a demo account (422 {@code INVITE_NOT_FOR_DEMO}). A teacher marked inactive in the catalog gets no
 * account either, also from an invite sent while he was active (422 {@code TEACHER_INACTIVE}).
 * <p>
 * People sign in with «логін або e-mail», so an account with an e-mail needs no username from its owner: when the
 * request has none, the account keeps its username or gets one derived from the address ({@link EmailUsernames}).
 */
@Service
public class InviteService {

    private static final Logger log = LoggerFactory.getLogger(InviteService.class);
    static final String NOT_FOUND = "Запрошення не знайдено. Перевірте посилання або попросіть нове.";
    /** SPA pages of the links: registration and a new password. */
    static final String INVITE_PATH = "/invite/{token}";
    static final String PASSWORD_PATH = "/password/{token}";
    /** How many usernames derived from an e-mail ({@code base}, {@code base-2}, …) are tried before giving up. */
    static final int DERIVED_USERNAME_ATTEMPTS = 100;

    private final InviteRepository invites;
    private final TeacherRepository teachers;
    private final CatalogQueries catalog;
    private final IdentityProvider identityProvider;
    private final IdentityProperties properties;
    private final AppProperties appProperties;
    private final AccountEmails emails;
    private final AccountLinkLocks locks;
    private final Clock clock;

    public InviteService(InviteRepository invites, TeacherRepository teachers, CatalogQueries catalog,
                         IdentityProvider identityProvider, IdentityProperties properties, AppProperties appProperties,
                         AccountEmails emails, AccountLinkLocks locks, Clock clock) {
        this.invites = invites;
        this.teachers = teachers;
        this.catalog = catalog;
        this.identityProvider = identityProvider;
        this.emails = emails;
        this.locks = locks;
        this.properties = properties;
        this.appProperties = appProperties;
        this.clock = StandClock.real(clock); // expiry follows real time, not the stand time
    }

    @Transactional
    public InviteCreatedDto create(UUID teacherId, String actor) {
        return create(teacherId, null, actor);
    }

    /**
     * An invite; with {@code rawEmail} the teacher's account gets that address first ({@link #attachEmail}), so
     * letters reach him from the start.
     *
     * @throws org.springframework.web.ErrorResponseException 409 {@code EMAIL_TAKEN} / {@code EMAIL_FROM_GOOGLE},
     *                                                        503 sign-in service down
     */
    @Transactional
    public InviteCreatedDto create(UUID teacherId, String rawEmail, String actor) {
        String email = AccountEmails.normalize(rawEmail);
        Teacher teacher = teachers.findById(teacherId)
                .orElseThrow(() -> FieldValidationException.of("teacherId", "Викладача не знайдено."));
        if (!teacher.isActive()) {
            throw new BusinessRuleException("TEACHER_INACTIVE",
                    "Викладач «%s» неактивний: спершу активуйте його в каталозі.".formatted(teacher.getShortName()));
        }
        refuseUsableAccount(teacher);
        String accountEmail = email == null ? null : attachEmail(teacher, email, actor);
        Instant now = clock.instant();
        invites.findAllByTeacherIdAndUsedAtIsNullAndRevokedAtIsNull(teacherId).forEach(old -> old.revoke(now));
        String token = InviteTokens.newToken();
        Invite invite = invites.save(new Invite(teacherId, InviteTokens.hash(token), now.plus(properties.inviteTtl()),
                actor));
        return new InviteCreatedDto(invite.getId(), token, link(token), invite.getExpiresAt(), TeacherRef.of(teacher),
                accountEmail);
    }

    /**
     * The teacher's account gets {@code email}: an existing one (also a revoked one: the invite is refused later
     * anyway) is changed by the rules of {@link AccountEmails}; without one an account with the address, the role
     * TEACHER and no password is created and linked, as a grant by e-mail in «Доступи» does. The invite then sets
     * its username and password ({@link #restore}). An office account (ADMIN or DISPATCHER) is not changed by an
     * invite.
     *
     * @return the address the account has now
     */
    private String attachEmail(Teacher teacher, String email, String actor) {
        Optional<Account> existing;
        try {
            existing = existingAccount(teacher);
        } catch (IdentityProviderException unavailable) {
            throw IdentityProblems.identityLookupUnavailable(unavailable);
        }
        if (existing.isPresent()) {
            if (office(existing.get())) {
                throw new BusinessRuleException("INVITE_NOT_FOR_ADMIN", "Обліковий запис викладача має роль "
                        + "адміністратора чи диспетчера: змініть його адресу в «Доступах».");
            }
            if (emails.set(existing.get(), email)) {
                revokePasswordLinks(existing.get().id(), clock.instant());
            }
            return email;
        }
        UUID id = UUID.randomUUID();
        locks.lockAccountAndTeacher(id, teacher.getId());
        // якщо транзакція не закомітиться (запрошення чи зв'язок не збережено), обліковий запис не має лишитися
        TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
            @Override
            public void afterCompletion(int status) {
                if (status != STATUS_COMMITTED) {
                    deleteQuietly(id);
                }
            }
        });
        try {
            identityProvider.createUser(new NewAccount(id, null, email, displayName(teacher), Set.of(Roles.TEACHER),
                    null));
        } catch (IdentityProvider.EmailTakenException taken) {
            throw IdentityProblems.accessConflict("EMAIL_TAKEN", AccountEmails.EMAIL_TAKEN);
        } catch (IdentityProviderException unavailable) {
            throw IdentityProblems.identityChangeUnavailable(unavailable);
        }
        teacher.setAccountId(id);
        log.info("Invite for teacher {}: account {} created with an e-mail by {}", teacher.getId(), id, actor);
        return email;
    }

    /**
     * An invite lives a week and is easily forwarded, and accepting it sets the password of the linked account. For
     * an account the teacher already uses (enabled, with a password or Google), that would be a week-long reset link:
     * refused with 422 {@code TEACHER_HAS_ACCOUNT}; a forgotten password goes through the 24-hour password link of
     * «Доступи». A demo account is never touched by an invite (422 {@code INVITE_NOT_FOR_DEMO}).
     */
    private void refuseUsableAccount(Teacher teacher) {
        Optional<Account> existing;
        try {
            existing = existingAccount(teacher);
        } catch (IdentityProviderException unavailable) {
            throw IdentityProblems.identityLookupUnavailable(unavailable);
        }
        existing.ifPresent(account -> {
            if (account.demo()) {
                throw notForDemo();
            }
            if (usable(account) && !office(account)) {
                throw new BusinessRuleException("TEACHER_HAS_ACCOUNT", "Викладач уже має робочий обліковий запис. "
                        + "Якщо він забув пароль, створіть посилання для пароля в «Доступах»: воно діє добу.");
            }
        });
    }

    /**
     * An office account (ADMIN or DISPATCHER): a week-long, forwardable invite never changes it; its password goes
     * only through the 24-hour password link of «Доступи».
     */
    private static boolean office(Account account) {
        return account.roles().stream().anyMatch(Roles.OFFICE::contains);
    }

    /** The teacher can sign in with it today: enabled, and with a password or a Google binding. */
    private static boolean usable(Account account) {
        return account.enabled() && (account.hasPassword() || account.googleLinked());
    }

    private static BusinessRuleException notForDemo() {
        return new BusinessRuleException("INVITE_NOT_FOR_DEMO", "Це демонстраційний обліковий запис: запрошення "
                + "його не змінює.");
    }

    /** Newest first; optionally of one teacher. */
    @Transactional(readOnly = true)
    public List<InviteDto> list(UUID teacherId) {
        List<Invite> found = teacherId == null
                ? invites.findAllByTeacherIdIsNotNullOrderByCreatedAtDesc()
                : invites.findAllByTeacherIdOrderByCreatedAtDesc(teacherId);
        Map<UUID, TeacherRef> refs = catalog.teacherRefs(found.stream().map(Invite::getTeacherId)
                .collect(Collectors.toSet()));
        Instant now = clock.instant();
        return found.stream()
                .map(invite -> new InviteDto(invite.getId(), refs.get(invite.getTeacherId()), invite.status(now),
                        invite.getExpiresAt(), invite.getUsedAt(), invite.getRevokedAt(), invite.getCreatedAt(),
                        invite.getCreatedBy()))
                .toList();
    }

    /** What the registration (or password) page shows before the form. */
    @Transactional(readOnly = true)
    public InviteInfoDto inspect(String token) {
        Invite invite = findByToken(token);
        InviteStatus status = invite.status(clock.instant());
        if (invite.isPasswordLink()) {
            Account account = linkedAccount(invite);
            if (account.revoked() && status == InviteStatus.ACTIVE) {
                status = InviteStatus.REVOKED;
            }
            boolean valid = status == InviteStatus.ACTIVE;
            return new InviteInfoDto(valid, status, account.displayName(), invite.getExpiresAt(), InviteKind.PASSWORD,
                    account.username(), valid ? account.email() : null);
        }
        Teacher teacher = teachers.findById(invite.getTeacherId()).orElseThrow(() -> new NotFoundException(NOT_FOUND));
        if (!teacher.isActive() && status == InviteStatus.ACTIVE) {
            status = InviteStatus.REVOKED;
        }
        boolean valid = status == InviteStatus.ACTIVE;
        return new InviteInfoDto(valid, status, displayName(teacher), invite.getExpiresAt(), InviteKind.INVITE, null,
                valid ? inviteEmail(invite, teacher) : null);
    }

    /**
     * The e-mail the teacher will sign in with after accepting the invite: that of his linked account, when the
     * invite can still set it up. An account the invite refuses (revoked, demo, office, already in use) is not
     * described, so a forwarded link does not tell its address. When {@code auth} cannot be asked, {@code null}: the
     * page then asks for a username as before, and accepting reports the outage itself.
     */
    private String inviteEmail(Invite invite, Teacher teacher) {
        try {
            return existingAccount(teacher)
                    .filter(account -> !account.revoked() && !account.demo() && !office(account) && !usable(account))
                    .map(Account::email)
                    .orElse(null);
        } catch (IdentityProviderException unavailable) {
            log.warn("Could not read the account of invite {}; the page asks for a username", invite.getId(),
                    unavailable);
            return null;
        }
    }

    /**
     * A password link for an account (DESIGN §4.6, «Посилання для пароля» in «Доступи»): older open links of the
     * account are revoked, so only the latest one works. A revoked account gets none. It lives
     * {@code app.identity.password-link-ttl} (a day), shorter than an invite: it sets the password of any account,
     * an admin's too.
     *
     * @throws NotFoundException no such account in {@code auth}
     * @throws org.springframework.web.ErrorResponseException 409 {@code ACCOUNT_REVOKED}, 503 sign-in service down
     */
    @Transactional
    public PasswordLinkDto createPasswordLink(UUID accountId, String actor) {
        Account account;
        try {
            account = identityProvider.findUser(accountId)
                    .orElseThrow(() -> NotFoundException.of("Обліковий запис", accountId));
        } catch (IdentityProviderException unavailable) {
            throw IdentityProblems.identityLookupUnavailable(unavailable);
        }
        if (account.revoked()) {
            throw IdentityProblems.accessConflict("ACCOUNT_REVOKED", "Спершу поверніть доступ.");
        }
        Instant now = clock.instant();
        revokePasswordLinks(accountId, now);
        String token = InviteTokens.newToken();
        Invite link = invites.save(Invite.forAccount(accountId, InviteTokens.hash(token),
                now.plus(properties.passwordLinkTtl()), actor));
        log.info("Password link {} created for account {} by {}", link.getId(), accountId, actor);
        return new PasswordLinkDto(link(PASSWORD_PATH, token), link.getExpiresAt());
    }

    /** Revokes the open password links of an account (a newer link, revoked access, another e-mail). */
    void revokePasswordLinks(UUID accountId, Instant now) {
        invites.findAllByAccountIdAndUsedAtIsNullAndRevokedAtIsNull(accountId).forEach(old -> old.revoke(now));
    }

    /** Revokes the open invites of a teacher (revoked access, another e-mail of his account). */
    void revokeTeacherInvites(UUID teacherId, Instant now) {
        invites.findAllByTeacherIdAndUsedAtIsNullAndRevokedAtIsNull(teacherId).forEach(old -> old.revoke(now));
    }

    /**
     * @throws NotFoundException      unknown token (404)
     * @throws org.springframework.web.ErrorResponseException 410 used / expired / revoked invite or revoked
     *                                account, 503 sign-in service down
     * @throws ConflictException      username taken, or another username than the teacher's account (409)
     * @throws BusinessRuleException  {@code INVITE_NOT_FOR_ADMIN} (422): the teacher's account has the role ADMIN
     *                                or DISPATCHER; {@code TEACHER_INACTIVE} (422): the teacher left the catalog's
     *                                active ones after the invite was sent
     * @throws FieldValidationException no {@code rawUsername} for an account without an e-mail (400)
     */
    @Transactional(noRollbackFor = IdentityProblems.AccessRevokedException.class)
    public AcceptedInviteDto accept(String token, String rawUsername, String password) {
        if (!InviteTokens.hasValidFormat(token)) {
            throw new NotFoundException(NOT_FOUND);
        }
        Invite invite = invites.lockByTokenHash(InviteTokens.hash(token)).orElseThrow(() -> new NotFoundException(NOT_FOUND));
        Instant now = clock.instant();
        InviteStatus status = invite.status(now);
        if (status != InviteStatus.ACTIVE) {
            if (status == InviteStatus.REVOKED && targetRevoked(invite)) {
                // доступ відкликали (D11): людина має знати саме це, а не «надіслали новіше»
                throw IdentityProblems.accessRevoked();
            }
            throw IdentityProblems.inviteGone(status);
        }
        String requested = rawUsername == null || rawUsername.isBlank() ? null
                : rawUsername.strip().toLowerCase(Locale.ROOT);
        if (requested != null && password.equalsIgnoreCase(requested)) {
            new FieldErrors().add("password", "Пароль не може збігатися з ім'ям користувача.").throwIfAny();
        }
        if (invite.isPasswordLink()) {
            return acceptPasswordLink(invite, requested, password, now);
        }
        Teacher teacher = teachers.findById(invite.getTeacherId()).orElseThrow(() -> new NotFoundException(NOT_FOUND));
        if (!teacher.isActive()) {
            throw new BusinessRuleException("TEACHER_INACTIVE", "Запрошення зараз не діє: вас позначено неактивним у "
                    + "списку викладачів. Зверніться до навчальної частини.");
        }
        UUID userId;
        String username;
        try {
            Optional<Account> existing = existingAccount(teacher);
            if (existing.isPresent() && existing.get().revoked()) {
                throw accessRevoked(invite, now);
            }
            if (existing.isPresent()) {
                userId = existing.get().id();
                username = restore(existing.get(), requested, password);
            } else {
                if (requested == null) {
                    throw usernameRequired();
                }
                userId = createAccount(teacher, requested, password);
                username = requested;
            }
        } catch (AccountRevokedException revoked) {
            // відкликали між перевіркою і викликом: auth не вмикає такий запис (D11)
            throw accessRevoked(invite, now);
        } catch (UsernameTakenException taken) {
            throw new ConflictException("Ім'я користувача «%s» уже зайняте. Виберіть інше.".formatted(requested));
        } catch (PasswordRejectedException rejected) {
            log.info("auth rejected the password of invite {}: {}", invite.getId(), rejected.reason());
            throw FieldValidationException.of("password", passwordRejected(rejected.reason()));
        } catch (AccountNotFoundException vanished) {
            log.error("Account of teacher {} vanished while accepting invite {}", teacher.getId(), invite.getId(),
                    vanished);
            throw IdentityProblems.identityUnavailable(vanished);
        } catch (IdentityProviderException unavailable) {
            log.error("Identity provider failed while accepting invite {}", invite.getId(), unavailable);
            throw IdentityProblems.identityUnavailable(unavailable);
        }
        teacher.setAccountId(userId);
        invite.markUsed(now);
        invites.findAllByTeacherIdAndUsedAtIsNullAndRevokedAtIsNull(teacher.getId()).stream()
                .filter(other -> !other.getId().equals(invite.getId()))
                .forEach(other -> other.revoke(now));
        log.info("Invite {} accepted: teacher {} linked to account {}", invite.getId(), teacher.getId(), userId);
        return new AcceptedInviteDto(username);
    }

    /**
     * A password link: the account keeps its username (or gets the chosen one, or one derived from its e-mail, if it
     * has none), gets the new password and is enabled; a revoked account is not (410, D11).
     */
    private AcceptedInviteDto acceptPasswordLink(Invite invite, String requested, String password, Instant now) {
        UUID accountId = invite.getAccountId();
        String username;
        try {
            Account account = linkedAccount(invite);
            if (account.revoked()) {
                throw accessRevoked(invite, now);
            }
            username = resolveUsername(account, requested, () -> new ConflictException(
                    "Ваше ім'я користувача — «%s». Вкажіть саме його.".formatted(account.username())));
            identityProvider.restoreAccess(accountId, password);
        } catch (AccountRevokedException revoked) {
            throw accessRevoked(invite, now);
        } catch (UsernameTakenException taken) {
            throw new ConflictException("Ім'я користувача «%s» уже зайняте. Виберіть інше.".formatted(requested));
        } catch (PasswordRejectedException rejected) {
            log.info("auth rejected the password of link {}: {}", invite.getId(), rejected.reason());
            throw FieldValidationException.of("password", passwordRejected(rejected.reason()));
        } catch (IdentityProviderException | AccountNotFoundException unavailable) {
            log.error("Identity provider failed while accepting password link {}", invite.getId(), unavailable);
            throw IdentityProblems.identityUnavailable(unavailable);
        }
        invite.markUsed(now);
        invites.findAllByAccountIdAndUsedAtIsNullAndRevokedAtIsNull(accountId).stream()
                .filter(other -> !other.getId().equals(invite.getId()))
                .forEach(other -> other.revoke(now));
        log.info("Password link {} used: account {} has a new password", invite.getId(), accountId);
        return new AcceptedInviteDto(username);
    }

    /**
     * Whether the account the link leads to (the teacher's, or the password link's) is revoked. An unreachable
     * {@code auth} counts as "not known to be revoked": the answer is then the plain «invite revoked».
     */
    private boolean targetRevoked(Invite invite) {
        try {
            UUID accountId = invite.isPasswordLink() ? invite.getAccountId()
                    : teachers.findById(invite.getTeacherId()).map(Teacher::getAccountId).orElse(null);
            return accountId != null && identityProvider.findUser(accountId).map(Account::revoked).orElse(false);
        } catch (IdentityProviderException unavailable) {
            log.warn("Could not check the account of revoked invite {}", invite.getId(), unavailable);
            return false;
        }
    }

    /** The account of a password link; 404 when {@code auth} no longer has it, 503 when it cannot be asked. */
    private Account linkedAccount(Invite invite) {
        try {
            return identityProvider.findUser(invite.getAccountId()).orElseThrow(() -> new NotFoundException(NOT_FOUND));
        } catch (IdentityProviderException unavailable) {
            throw IdentityProblems.identityLookupUnavailable(unavailable);
        }
    }

    private Invite findByToken(String token) {
        if (!InviteTokens.hasValidFormat(token)) {
            throw new NotFoundException(NOT_FOUND);
        }
        return invites.findByTokenHash(InviteTokens.hash(token)).orElseThrow(() -> new NotFoundException(NOT_FOUND));
    }

    /** The linked account if it still exists in {@code auth} (it may have been deleted there). */
    private Optional<Account> existingAccount(Teacher teacher) {
        return Optional.ofNullable(teacher.getAccountId()).flatMap(identityProvider::findUser);
    }

    /** 410 for a revoked account; the invite is revoked too and stays so (the transaction commits). */
    private static IdentityProblems.AccessRevokedException accessRevoked(Invite invite, Instant now) {
        invite.revoke(now);
        log.info("Invite {} refused: the linked account is revoked", invite.getId());
        return IdentityProblems.accessRevoked();
    }

    /** Gives the account access back; returns the username it signs in with. */
    private String restore(Account account, String requested, String password) {
        if (office(account)) {
            // запрошення — посилання для викладача, яке довго живе й легко пересилається; пароль адміністратора
            // чи диспетчера змінює лише окреме посилання для пароля з «Доступів». Ім'я облікового запису не називаємо
            throw new BusinessRuleException("INVITE_NOT_FOR_ADMIN", "Це запрошення не може змінити пароль "
                    + "вашого облікового запису. Попросіть адміністратора надіслати посилання для пароля.");
        }
        if (account.demo()) {
            throw notForDemo();
        }
        if (usable(account)) {
            // обліковим записом уже користуються (запрошення видали раніше чи доступ відновили іншим шляхом):
            // запрошення не скидає його пароль. Ім'я облікового запису не називаємо
            throw new BusinessRuleException("TEACHER_HAS_ACCOUNT", "Це запрошення не підходить до вашого облікового "
                    + "запису: ним уже користуються. Якщо ви забули пароль, зверніться до адміністратора.");
        }
        // власник посилання не має дізнатися логін: його й так знає справжній викладач
        String username = resolveUsername(account, requested, () -> new ConflictException("Це запрошення не "
                + "підходить до вказаного імені користувача. Вкажіть ім'я свого облікового запису або зверніться до "
                + "адміністратора."));
        identityProvider.restoreAccess(account.id(), password);
        identityProvider.grantRole(account.id(), Roles.TEACHER);
        return username;
    }

    /**
     * The username the account signs in with after the link: its own (a different {@code requested} one →
     * {@code mismatch}), else the requested one, else one derived from its e-mail. Without a requested username an
     * account with no e-mail gets 400: there is nothing else to sign in with.
     */
    private String resolveUsername(Account account, String requested, Supplier<ConflictException> mismatch) {
        if (requested == null && account.email() == null) {
            throw usernameRequired();
        }
        if (account.username() != null) {
            if (requested != null && !account.username().equalsIgnoreCase(requested)) {
                throw mismatch.get();
            }
            return account.username();
        }
        if (requested != null) {
            // доступ надали за e-mail у «Доступах», а людина сама вибрала ім'я користувача
            identityProvider.setUsername(account.id(), requested);
            return requested;
        }
        return assignUsernameFromEmail(account);
    }

    /**
     * Sets the first free username derived from the account's e-mail: {@code base}, then {@code base-2},
     * {@code base-3}, … ({@code auth} answers «taken» the same way as for a chosen username, so a race is safe too).
     */
    private String assignUsernameFromEmail(Account account) {
        String base = EmailUsernames.base(account.email());
        for (int attempt = 1; attempt <= DERIVED_USERNAME_ATTEMPTS; attempt++) {
            String candidate = EmailUsernames.candidate(base, attempt);
            try {
                identityProvider.setUsername(account.id(), candidate);
                log.info("Account {} got the username {} derived from its e-mail", account.id(), candidate);
                return candidate;
            } catch (UsernameTakenException taken) {
                // наступний кандидат: base-2, base-3, …
            }
        }
        throw new ConflictException("Не вдалося підібрати ім'я користувача за вашою адресою e-mail. Зверніться до "
                + "адміністратора.");
    }

    private static FieldValidationException usernameRequired() {
        return FieldValidationException.of("username", "Вкажіть ім'я користувача.");
    }

    private UUID createAccount(Teacher teacher, String username, String password) {
        NewAccount account = NewAccount.teacher(username, displayName(teacher), password);
        // якщо транзакція не закомітиться (зв'язок з викладачем не збережено), обліковий запис не має лишитися;
        // реєструємо до виклику: auth міг створити запис, навіть якщо відповідь не дійшла
        TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
            @Override
            public void afterCompletion(int status) {
                if (status != STATUS_COMMITTED) {
                    deleteQuietly(account.id());
                }
            }
        });
        return identityProvider.createUser(account);
    }

    private void deleteQuietly(UUID userId) {
        try {
            identityProvider.deleteUser(userId);
        } catch (RuntimeException failed) {
            log.error("Orphan account {} in auth after a failed invite; delete it by hand", userId, failed);
        }
    }

    /** Ukrainian text of a {@code password-rejected} reason of {@code auth}. */
    static String passwordRejected(String reason) {
        return switch (reason == null ? "" : reason) {
            case "too-short" -> "Пароль має містити щонайменше %d символів.".formatted(InviteDtos.MIN_PASSWORD);
            case "too-long" -> "Пароль задовгий: щонайбільше %d символів, а кирилицею — %d."
                    .formatted(InviteDtos.MAX_PASSWORD, InviteDtos.MAX_PASSWORD_CYRILLIC);
            case "missing-letter" -> "Додайте в пароль хоча б одну літеру.";
            case "missing-digit" -> "Додайте в пароль хоча б одну цифру.";
            case "missing-symbol" -> "Додайте в пароль хоча б один символ, наприклад - ! _ або №.";
            case "same-as-username" -> "Пароль не може містити ім'я користувача.";
            case "same-as-email" -> "Пароль не може містити адресу e-mail чи її частину до @.";
            case "too-common" -> "Цей пароль надто поширений. Виберіть інший.";
            default -> "Пароль не відповідає правилам безпеки сервера входу.";
        };
    }

    private String link(String token) {
        return link(INVITE_PATH, token);
    }

    private String link(String path, String token) {
        return UriComponentsBuilder.fromUri(appProperties.publicWebUrl())
                .path(path)
                .buildAndExpand(token)
                .toUriString();
    }

    private static String displayName(Teacher teacher) {
        return TeacherNames.fullName(teacher.getLastName(), teacher.getFirstName(), teacher.getMiddleName(),
                teacher.getShortName());
    }
}
