package ua.vtc.rozklad.auth.internal;

import java.net.URI;
import java.time.Clock;
import java.time.Instant;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import ua.vtc.rozklad.auth.claim.ClaimRegistration;
import ua.vtc.rozklad.auth.claim.ClaimRuleException;
import ua.vtc.rozklad.auth.claim.ClaimTicket;
import ua.vtc.rozklad.auth.claim.ClaimTickets;

/**
 * Claim tickets for core (ROADMAP §5.8, DEC-34), behind the same core-only chain as the accounts API:
 * {@code POST} registers ({@code 201}, {@code 200} for an idempotent repeat), {@code GET /{id}} answers the state
 * ({@code OPEN | USED | REVOKED | EXPIRED}), {@code DELETE /{id}} revokes ({@code 204}, also when it is already
 * final). Problems: {@code urn:rozklad:auth:<code>} with the same {@code code}.
 */
@RestController
@RequestMapping("/internal/accounts/claim-tickets")
class InternalClaimTicketsController {

    private final ClaimRegistration registration;
    private final ClaimTickets tickets;
    private final Clock clock;

    InternalClaimTicketsController(ClaimRegistration registration, ClaimTickets tickets, Clock clock) {
        this.registration = registration;
        this.tickets = tickets;
        this.clock = clock;
    }

    @PostMapping
    ResponseEntity<TicketDto> register(@RequestBody(required = false) ClaimRegistration.Registration request,
            @RequestHeader(name = InternalAccountsController.ACTOR, required = false) String actor) {
        boolean created = registration.register(request, actor);
        return ResponseEntity.status(created ? HttpStatus.CREATED : HttpStatus.OK).body(current(request.id()));
    }

    @GetMapping("/{id}")
    TicketDto state(@PathVariable UUID id) {
        return current(id);
    }

    @DeleteMapping("/{id}")
    ResponseEntity<Void> revoke(@PathVariable UUID id,
            @RequestHeader(name = InternalAccountsController.ACTOR, required = false) String actor) {
        registration.revoke(id, actor);
        return ResponseEntity.noContent().build();
    }

    @ExceptionHandler(ClaimRuleException.class)
    ResponseEntity<ProblemDetail> refused(ClaimRuleException refused) {
        HttpStatus status = HttpStatus.valueOf(refused.status());
        ProblemDetail problem = ProblemDetail.forStatusAndDetail(status, refused.getMessage());
        problem.setType(URI.create(InternalAccountsController.PROBLEM_BASE + refused.code()));
        problem.setProperty("code", refused.code());
        return ResponseEntity.status(status).body(problem);
    }

    private TicketDto current(UUID id) {
        Instant now = clock.instant();
        ClaimTicket ticket = tickets.findById(id)
                .orElseThrow(() -> new ClaimRuleException(404, "not-found", "Claim ticket not found"));
        return new TicketDto(ticket.id(), ticket.accountId(), ticket.state(now), ticket.expiresAt(), ticket.usedAt());
    }

    /** A ticket as core sees it: never the hash. */
    record TicketDto(UUID id, UUID accountId, ClaimTicket.State state, Instant expiresAt, Instant usedAt) {
    }
}
