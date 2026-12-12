package ua.vtc.rozklad.auth.claim;

import java.time.Clock;
import java.time.Instant;
import java.util.Locale;
import java.util.Optional;
import java.util.UUID;
import java.util.regex.Pattern;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.util.StringUtils;
import ua.vtc.rozklad.auth.account.Account;
import ua.vtc.rozklad.auth.account.AccountRepository;
import ua.vtc.rozklad.auth.account.FederatedIdentities;
import ua.vtc.rozklad.auth.account.Roles;

/**
 * Core registers and revokes claim tickets here ({@code /internal/accounts/claim-tickets}, DEC-34). One open ticket
 * per account: a new one revokes the others in the same transaction. The prepared account may already exist (core
 * granted it by e-mail, lane 1-3a) as long as it is a student account without a Google binding yet; otherwise the
 * Google sign-in creates it.
 */
@Service
public class ClaimRegistration {

    private static final Logger log = LoggerFactory.getLogger(ClaimRegistration.class);
    private static final Pattern DOMAIN = Pattern.compile("^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$");
    private static final int MAX_ACTOR = 100;

    private final ClaimTickets tickets;
    private final AccountRepository accounts;
    private final FederatedIdentities bindings;
    private final ClaimProperties properties;
    private final Clock clock;

    public ClaimRegistration(ClaimTickets tickets, AccountRepository accounts, FederatedIdentities bindings,
            ClaimProperties properties, Clock clock) {
        this.tickets = tickets;
        this.accounts = accounts;
        this.bindings = bindings;
        this.properties = properties;
        this.clock = clock;
    }

    /**
     * Registers the ticket; {@code false} when the same id with the same hash is already there (an idempotent repeat
     * after a timeout), which changes nothing.
     *
     * @throws ClaimRuleException 400 {@code validation}; 409 {@code account-is-staff}, {@code account-not-student},
     *                            {@code already-linked}, {@code account-disabled}, {@code code-taken},
     *                            {@code ticket-exists}
     */
    @Transactional
    public boolean register(Registration request, String actor) {
        Instant now = clock.instant();
        ClaimTickets.NewTicket ticket = validate(request, now);
        if (tickets.findById(ticket.id()).isPresent()) {
            if (tickets.sameHash(ticket.id(), ticket.codeHash())) {
                return false;
            }
            throw new ClaimRuleException(409, "ticket-exists", "A ticket with this id but another code exists");
        }
        // рядок облікового запису блокується, якщо він є: паралельна реєстрація двох кодів одного студента чекає
        accounts.lockRow(ticket.accountId());
        Optional<Account> account = accounts.findById(ticket.accountId());
        if (account.isPresent()) {
            checkAccount(account.get());
        }
        if (tickets.hashTaken(ticket.codeHash())) {
            throw new ClaimRuleException(409, "code-taken", "This code is already registered");
        }
        int replaced = tickets.revokeOpenOf(ticket.accountId(), now);
        try {
            tickets.insert(ticket, now, actor(actor));
        } catch (DataIntegrityViolationException race) {
            String message = String.valueOf(race.getMostSpecificCause().getMessage());
            if (message.contains("uq_claim_ticket_code")) {
                throw new ClaimRuleException(409, "code-taken", "This code is already registered");
            }
            if (message.contains("uq_claim_ticket_open_account") || message.contains("claim_ticket_pkey")) {
                throw new ClaimRuleException(409, "ticket-exists", "Another ticket of this account was registered");
            }
            throw race;
        }
        log.info("claim ticket {} registered for account {} by {} ({} replaced)", ticket.id(), ticket.accountId(),
                actor(actor), replaced);
        return true;
    }

    /** Revokes an open ticket; {@code false} when it was already used or revoked. */
    @Transactional
    public boolean revoke(UUID id, String actor) {
        if (tickets.findById(id).isEmpty()) {
            throw new ClaimRuleException(404, "not-found", "Claim ticket not found");
        }
        boolean revoked = tickets.revoke(id, clock.instant());
        log.info("claim ticket {} revoke by {}: {}", id, actor(actor), revoked ? "revoked" : "already final");
        return revoked;
    }

    private void checkAccount(Account account) {
        if (Roles.anyStaff(account.roles())) {
            throw new ClaimRuleException(409, "account-is-staff", "The prepared account is a staff account");
        }
        if (!account.roles().contains(Roles.STUDENT)) {
            throw new ClaimRuleException(409, "account-not-student", "The prepared account is not a student account");
        }
        if (!account.enabled()) {
            throw new ClaimRuleException(409, "account-disabled", "The prepared account is disabled");
        }
        if (bindings.subjectOf(account.id()).isPresent()) {
            throw new ClaimRuleException(409, "already-linked", "The prepared account already signs in with Google");
        }
    }

    private ClaimTickets.NewTicket validate(Registration request, Instant now) {
        if (request == null || request.id() == null || request.accountId() == null || request.expiresAt() == null) {
            throw validation("id, accountId and expiresAt are required");
        }
        byte[] hash = ClaimCodes.parseHash(request.codeHash())
                .orElseThrow(() -> validation("codeHash must be 64 lower-case hex characters"));
        if (!request.expiresAt().isAfter(now) || request.expiresAt().isAfter(now.plus(properties.maxTicketLifetime()))) {
            throw validation("expiresAt must be in the future and within " + properties.maxTicketLifetime());
        }
        String displayName = text(request.displayName(), 200, "displayName", true);
        String hint = text(request.studentHint(), 120, "studentHint", true);
        String group = text(request.groupCode(), 32, "groupCode", false);
        String domain = null;
        if (StringUtils.hasText(request.emailDomain())) {
            domain = request.emailDomain().strip().toLowerCase(Locale.ROOT);
            if (domain.length() > 255 || !DOMAIN.matcher(domain).matches()) {
                throw validation("emailDomain is not a domain name");
            }
        }
        return new ClaimTickets.NewTicket(request.id(), hash, request.accountId(), displayName, hint, group, domain,
                request.expiresAt());
    }

    private static String text(String value, int max, String name, boolean required) {
        if (!StringUtils.hasText(value)) {
            if (required) {
                throw validation(name + " is required");
            }
            return null;
        }
        String text = value.strip();
        if (text.length() > max || text.chars().anyMatch(Character::isISOControl)) {
            throw validation(name + " must be at most " + max + " characters without control characters");
        }
        return text;
    }

    private static String actor(String actor) {
        if (!StringUtils.hasText(actor)) {
            return "rozklad-core";
        }
        String value = actor.strip().replaceAll("[\\r\\n\\p{Cntrl}]", "_");
        return value.length() > MAX_ACTOR ? value.substring(0, MAX_ACTOR) : value;
    }

    private static ClaimRuleException validation(String message) {
        return new ClaimRuleException(400, "validation", message);
    }

    /** What core sends; {@code codeHash} is the hex SHA-256 of the canonical code ({@link ClaimCodes}). */
    public record Registration(UUID id, String codeHash, UUID accountId, String displayName, String studentHint,
            String groupCode, String emailDomain, Instant expiresAt) {
    }
}
