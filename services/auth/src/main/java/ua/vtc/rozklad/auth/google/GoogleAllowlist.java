package ua.vtc.rozklad.auth.google;

import java.time.Instant;
import java.util.Optional;
import java.util.UUID;
import java.util.Set;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;
import ua.vtc.rozklad.auth.account.Account;
import ua.vtc.rozklad.auth.account.AccountRepository;
import ua.vtc.rozklad.auth.account.FederatedIdentities;
import ua.vtc.rozklad.auth.account.Roles;
import ua.vtc.rozklad.auth.claim.ClaimTicket;
import ua.vtc.rozklad.auth.claim.ClaimTickets;
import ua.vtc.rozklad.auth.config.GoogleProperties;
import ua.vtc.rozklad.auth.login.LoginAttempts.Outcome;

/**
 * Who may sign in with Google (DESIGN §4.4). The access list is the set of enabled accounts: an account
 * created in «Доступи» (or by an invite) with this e-mail. Being on the college domain alone never grants
 * access, so a student with a {@code vtc.vn.ua} address is refused unless an admin added that address.
 *
 * <ol>
 *   <li>{@code email_verified} must be true;</li>
 *   <li>the domain rule ({@link #domainAllows});</li>
 *   <li>an existing binding by {@code sub} decides (an e-mail change at Google keeps working);</li>
 *   <li>otherwise the account with this e-mail is bound on its first Google sign-in, unless it is already
 *       bound to another Google account (a recreated Workspace account: an admin unbinds first);</li>
 *   <li>a STUDENT account ({@link #studentDomainAllows}) signs in only with a Workspace account of the configured
 *       domain, whatever {@code allowConsumerAccounts} says: a consumer Google account cannot prove it belongs to
 *       the student, and a wrong link would show one student's grades to another (ROADMAP §12).</li>
 * </ol>
 * With a claim code pending in the session ({@link #decide(GoogleIdentity, Instant, Optional)}, ROADMAP §5.8) the
 * paper slip is the access grant instead: see {@link #claim}.
 */
@Component
public class GoogleAllowlist {

    private static final Logger log = LoggerFactory.getLogger(GoogleAllowlist.class);
    static final String CLAIM_ACTOR = "claim-code";

    private final AccountRepository accounts;
    private final FederatedIdentities bindings;
    private final GoogleProperties properties;
    private final ClaimTickets tickets;

    public GoogleAllowlist(AccountRepository accounts, FederatedIdentities bindings, GoogleProperties properties,
            ClaimTickets tickets) {
        this.accounts = accounts;
        this.bindings = bindings;
        this.properties = properties;
        this.tickets = tickets;
    }

    /**
     * {@link #decide(GoogleIdentity, Instant)}, or with a pending claim ticket {@link #claim}. The ticket comes only
     * from the server-side session ({@code ClaimSession}), never from anything the callback carries.
     */
    @Transactional
    public Decision decide(GoogleIdentity identity, Instant now, Optional<UUID> claimTicket) {
        return claimTicket.isPresent() ? claim(identity, claimTicket.get(), now) : decide(identity, now);
    }

    /**
     * Completes a claim code (S-02): the ticket row is locked (two browsers with one code: the second sees it used),
     * must be open, the Google account must pass the student domain rule and the ticket's own domain, and its
     * {@code sub} must be free or already bound to the prepared account. Then the prepared account is created as
     * STUDENT without a password (or the existing student account is used), bound to the {@code sub}, the ticket is
     * marked used and the person is signed in. Any refusal leaves the ticket open, except that it may have expired.
     */
    Decision claim(GoogleIdentity identity, UUID ticketId, Instant now) {
        if (!identity.emailVerified() || identity.email() == null) {
            return Decision.refused(Outcome.EMAIL_UNVERIFIED, null);
        }
        Optional<ClaimTicket> found = tickets.lockById(ticketId);
        if (found.isEmpty() || found.get().state(now) != ClaimTicket.State.OPEN) {
            log.info("claim ticket {} is no longer open at the Google step", ticketId);
            return Decision.refused(Outcome.CLAIM_INVALID, found.map(ClaimTicket::accountId).orElse(null));
        }
        ClaimTicket ticket = found.get();
        UUID accountId = ticket.accountId();
        if (!studentDomainAllows(identity, properties.domain())
                || ticket.emailDomain() != null && !ticket.emailDomain().equals(identity.emailDomain())) {
            return Decision.refused(Outcome.DOMAIN_MISMATCH, accountId);
        }
        Optional<UUID> bound = bindings.accountOf(identity.subject());
        if (bound.isPresent() && !bound.get().equals(accountId)) {
            // цей Google-акаунт уже належить іншому обліковому запису: одна людина — один запис
            return Decision.refused(Outcome.CLAIM_CONFLICT, accountId);
        }
        accounts.lockRow(accountId);
        Optional<Account> existing = accounts.findById(accountId);
        if (existing.isPresent()) {
            Account account = existing.get();
            if (!Set.of(Roles.STUDENT).equals(account.roles())) {
                return Decision.refused(Outcome.CLAIM_CONFLICT, accountId);
            }
            if (bound.isEmpty() && bindings.subjectOf(accountId).isPresent()) {
                return Decision.refused(Outcome.CLAIM_CONFLICT, accountId);
            }
            if (!account.enabled()) {
                return Decision.refused(account.revoked() ? Outcome.REVOKED : Outcome.DISABLED, accountId);
            }
            if (accounts.findByEmail(identity.email()).filter(other -> !other.id().equals(accountId)).isPresent()) {
                // адреса належить іншому запису: чужий бланк не прив'язує до студента Google-акаунт працівника
                return Decision.refused(Outcome.CLAIM_CONFLICT, accountId);
            }
        } else {
            if (accounts.findByEmail(identity.email()).isPresent()) {
                // адреса вже має інший обліковий запис (працівника чи іншого студента)
                return Decision.refused(Outcome.CLAIM_CONFLICT, accountId);
            }
            // той самий id не вставить ніхто інший: квиток заблоковано; гонку за e-mail вирішить унікальний індекс
            accounts.insert(new AccountRepository.NewAccount(accountId, null, identity.email(),
                    ticket.displayName(), Set.of(Roles.STUDENT), null, false), now, CLAIM_ACTOR);
            log.info("account {} created by claim ticket {}", accountId, ticketId);
        }
        if (bound.isEmpty()
                && !bindings.bind(accountId, identity.subject(), identity.email(), identity.hostedDomain(), now)) {
            return Decision.refused(Outcome.CLAIM_CONFLICT, accountId);
        }
        tickets.markUsed(ticketId, now);
        log.info("claim ticket {} used by account {}", ticketId, accountId);
        Account account = accounts.findById(accountId).orElseThrow();
        return signIn(account, identity, now, Outcome.DISABLED);
    }

    /** The decision for one Google sign-in; a success binds the account and records the sign-in time. */
    @Transactional
    public Decision decide(GoogleIdentity identity, Instant now) {
        if (!identity.emailVerified() || identity.email() == null) {
            return Decision.refused(Outcome.EMAIL_UNVERIFIED, null);
        }
        if (!domainAllows(identity, properties.domain(), properties.allowConsumerAccounts())) {
            return Decision.refused(Outcome.DOMAIN_MISMATCH, null);
        }
        Optional<UUID> bound = bindings.accountOf(identity.subject());
        if (bound.isPresent()) {
            Account account = accounts.findById(bound.get()).orElse(null);
            if (account != null && !studentAllowed(account, identity)) {
                return Decision.refused(Outcome.DOMAIN_MISMATCH, account.id());
            }
            return signIn(account, identity, now, Outcome.DISABLED);
        }
        Optional<Account> byEmail = accounts.findByEmail(identity.email());
        if (byEmail.isEmpty() || !byEmail.get().enabled()) {
            return Decision.refused(Outcome.NOT_ALLOWED, byEmail.map(Account::id).orElse(null));
        }
        Account account = byEmail.get();
        if (!studentAllowed(account, identity)) {
            return Decision.refused(Outcome.DOMAIN_MISMATCH, account.id());
        }
        if (bindings.subjectOf(account.id()).isPresent()) {
            return Decision.refused(Outcome.IDENTITY_CONFLICT, account.id());
        }
        if (!bindings.bind(account.id(), identity.subject(), identity.email(), identity.hostedDomain(), now)) {
            // одночасний перший вхід: перечитуємо прив'язку замість помилки унікальності
            Optional<UUID> winner = bindings.accountOf(identity.subject());
            if (winner.isEmpty() || !winner.get().equals(account.id())) {
                return Decision.refused(Outcome.IDENTITY_CONFLICT, account.id());
            }
        }
        return signIn(account, identity, now, Outcome.NOT_ALLOWED);
    }

    private Decision signIn(Account account, GoogleIdentity identity, Instant now, Outcome whenDisabled) {
        if (account == null) {
            return Decision.refused(Outcome.NOT_ALLOWED, null);
        }
        if (!account.enabled()) {
            return Decision.refused(account.revoked() ? Outcome.REVOKED : whenDisabled, account.id());
        }
        bindings.recordLogin(identity.subject(), now);
        accounts.recordLogin(account.id(), now);
        return new Decision(Outcome.SUCCESS, account);
    }

    /**
     * The domain rule. With a configured domain, an address on that domain must come with the same {@code hd}
     * (a consumer Google account registered on a college address has none and is refused); an address on any
     * other domain passes only with {@code allowConsumerAccounts}. Without a configured domain there is no rule
     * (local testing; production refuses that unless consumer accounts are allowed explicitly).
     */
    static boolean domainAllows(GoogleIdentity identity, String domain, boolean allowConsumerAccounts) {
        if (domain == null) {
            return true;
        }
        if (domain.equals(identity.emailDomain())) {
            return domain.equals(identity.hostedDomain());
        }
        return allowConsumerAccounts;
    }

    private boolean studentAllowed(Account account, GoogleIdentity identity) {
        return !account.roles().contains(Roles.STUDENT) || studentDomainAllows(identity, properties.domain());
    }

    /**
     * The domain rule for students: with a configured domain, only an address on it with the same {@code hd}
     * (consumer accounts never, even when staff may use them). Without a configured domain there is no rule, as
     * for staff (local testing with the mock).
     */
    static boolean studentDomainAllows(GoogleIdentity identity, String domain) {
        return domain == null || domain.equals(identity.emailDomain()) && domain.equals(identity.hostedDomain());
    }

    /**
     * @param outcome  {@code SUCCESS} or the refusal, as it goes to {@code login_attempt}
     * @param account  the signed-in account (success only)
     * @param accountId the account the refusal concerns, if any (journal only)
     */
    public record Decision(Outcome outcome, Account account, UUID accountId) {

        Decision(Outcome outcome, Account account) {
            this(outcome, account, account.id());
        }

        static Decision refused(Outcome outcome, UUID accountId) {
            return new Decision(outcome, null, accountId);
        }

        public boolean allowed() {
            return outcome == Outcome.SUCCESS;
        }
    }
}
