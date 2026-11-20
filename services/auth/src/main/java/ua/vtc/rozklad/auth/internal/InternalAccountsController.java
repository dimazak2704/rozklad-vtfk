package ua.vtc.rozklad.auth.internal;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import ua.vtc.rozklad.auth.account.AccountAdministration;
import ua.vtc.rozklad.auth.account.AccountRuleException;
import ua.vtc.rozklad.auth.account.Roles;

/**
 * The internal accounts API for core (DESIGN §1.3): lookups by id, username, e-mail or a list of ids, a
 * filtered page for «Доступи», and the writes behind invites, password links and access grants. Errors are
 * RFC 9457 problems with a stable {@code type} ({@code urn:rozklad:auth:<code>}); {@code password-rejected}
 * adds {@code reason}. {@code X-Actor} names the admin for the audit columns.
 */
@RestController
@RequestMapping("/internal/accounts")
public class InternalAccountsController {

    static final String PROBLEM_BASE = "urn:rozklad:auth:";
    private static final int MAX_PAGE_SIZE = 200;
    static final int MAX_BATCH = 200;
    private static final Logger log = LoggerFactory.getLogger(InternalAccountsController.class);

    static final String ACTOR = "X-Actor";

    private final AccountQueries queries;
    private final AccountAdministration administration;

    public InternalAccountsController(AccountQueries queries, AccountAdministration administration) {
        this.queries = queries;
        this.administration = administration;
    }

    @GetMapping("/{id}")
    ResponseEntity<?> byId(@PathVariable UUID id) {
        return queries.byId(id).<ResponseEntity<?>>map(ResponseEntity::ok)
                .orElseGet(() -> problem(HttpStatus.NOT_FOUND, "not-found", "Account not found"));
    }

    /**
     * One of {@code username}, {@code email} (no filters), {@code ids} (filtered by {@code role} and
     * {@code excludeRole}); otherwise a filtered page ({@code q}, {@code role}, {@code excludeRole},
     * {@code enabled}). An unknown role in a filter is 400.
     */
    @GetMapping
    ResponseEntity<?> find(@RequestParam Optional<String> username, @RequestParam Optional<String> email,
            @RequestParam Optional<List<UUID>> ids, @RequestParam Optional<String> q,
            @RequestParam Optional<String> role, @RequestParam Optional<String> excludeRole,
            @RequestParam Optional<Boolean> enabled,
            @RequestParam(defaultValue = "0") int page, @RequestParam(defaultValue = "50") int size) {
        if (username.isPresent()) {
            return ResponseEntity.ok(queries.byUsername(username.get()).stream().toList());
        }
        if (email.isPresent()) {
            return ResponseEntity.ok(queries.byEmail(email.get()).stream().toList());
        }
        if (role.isPresent() && !Roles.ALL.contains(role.get())
                || excludeRole.isPresent() && !Roles.ALL.contains(excludeRole.get())) {
            return problem(HttpStatus.BAD_REQUEST, "validation", "Unknown role");
        }
        if (ids.isPresent()) {
            return ResponseEntity.ok(queries.byIds(ids.get(), role.orElse(null), excludeRole.orElse(null)));
        }
        if (page < 0 || size < 1 || size > MAX_PAGE_SIZE) {
            return problem(HttpStatus.BAD_REQUEST, "validation", "page >= 0, 1 <= size <= " + MAX_PAGE_SIZE);
        }
        return ResponseEntity.ok(queries.search(q.orElse(null), role.orElse(null), excludeRole.orElse(null),
                enabled.orElse(null), page, size));
    }

    /**
     * Idempotent create of up to {@value #MAX_BATCH} accounts with ids chosen by core (student provisioning): each
     * item is its own transaction and gets its own outcome, so one refusal never undoes the others and a retry of
     * the whole batch is safe. {@code EXISTING} leaves the stored account unchanged and returns it, so core can
     * compare. A malformed batch (empty, too long, an item without an id, a repeated id) is 400 as a whole.
     */
    @PostMapping("/batch")
    ResponseEntity<?> createBatch(@RequestBody(required = false) BatchRequest request,
            @RequestHeader(name = ACTOR, required = false) String actor) {
        List<CreateRequest> items = request == null || request.accounts() == null ? List.of() : request.accounts();
        if (items.isEmpty() || items.size() > MAX_BATCH) {
            return problem(HttpStatus.BAD_REQUEST, "validation", "accounts: 1.." + MAX_BATCH + " items");
        }
        Set<UUID> seen = new HashSet<>();
        for (CreateRequest item : items) {
            if (item == null || item.id() == null) {
                return problem(HttpStatus.BAD_REQUEST, "validation", "every account needs an id");
            }
            if (!seen.add(item.id())) {
                return problem(HttpStatus.BAD_REQUEST, "validation", "account " + item.id() + " is repeated");
            }
        }
        List<BatchResult> outcomes = new ArrayList<>(items.size());
        for (CreateRequest item : items) {
            try {
                boolean created = administration.create(item.id(), item.toNewAccount(), actor);
                outcomes.add(new BatchResult(item.id(), created ? Outcome.CREATED : Outcome.EXISTING, null, null));
            } catch (AccountRuleException refused) {
                outcomes.add(new BatchResult(item.id(), Outcome.REFUSED, null, problemOf(refused)));
            }
        }
        Map<UUID, AccountDto> stored = new HashMap<>();
        queries.byIds(outcomes.stream().filter(o -> o.outcome() != Outcome.REFUSED).map(BatchResult::id).toList())
                .forEach(account -> stored.put(account.id(), account));
        log.info("account batch: {} items, {} created, {} refused", items.size(),
                outcomes.stream().filter(o -> o.outcome() == Outcome.CREATED).count(),
                outcomes.stream().filter(o -> o.outcome() == Outcome.REFUSED).count());
        return ResponseEntity.ok(new BatchResponse(outcomes.stream()
                .map(o -> new BatchResult(o.id(), o.outcome(), stored.get(o.id()), o.problem())).toList()));
    }

    /** Idempotent create with the id chosen by core: 201 created, 200 when the id already exists (unchanged). */
    @PutMapping("/{id}")
    ResponseEntity<AccountDto> create(@PathVariable UUID id, @RequestBody CreateRequest request,
            @RequestHeader(name = ACTOR, required = false) String actor) {
        boolean created = administration.create(id, request.toNewAccount(), actor);
        return ResponseEntity.status(created ? HttpStatus.CREATED : HttpStatus.OK).body(current(id));
    }

    @PatchMapping("/{id}")
    AccountDto update(@PathVariable UUID id, @RequestBody AccountAdministration.AccountPatch patch,
            @RequestHeader(name = ACTOR, required = false) String actor) {
        administration.update(id, patch, actor);
        return current(id);
    }

    @PutMapping("/{id}/password")
    ResponseEntity<Void> setPassword(@PathVariable UUID id, @RequestBody PasswordRequest request,
            @RequestHeader(name = ACTOR, required = false) String actor) {
        administration.setPassword(id, request.password(), actor);
        return ResponseEntity.noContent().build();
    }

    @PostMapping("/{id}/revoke")
    AccountDto revoke(@PathVariable UUID id, @RequestHeader(name = ACTOR, required = false) String actor) {
        administration.revoke(id, actor);
        return current(id);
    }

    @PostMapping("/{id}/enable")
    AccountDto enable(@PathVariable UUID id, @RequestBody(required = false) EnableRequest request,
            @RequestHeader(name = ACTOR, required = false) String actor) {
        administration.enable(id, request != null && request.clearRevocation(), actor);
        return current(id);
    }

    @DeleteMapping("/{id}/federated/google")
    ResponseEntity<Void> unbindGoogle(@PathVariable UUID id,
            @RequestHeader(name = ACTOR, required = false) String actor) {
        administration.unbindGoogle(id, actor);
        return ResponseEntity.noContent().build();
    }

    @DeleteMapping("/{id}")
    ResponseEntity<Void> delete(@PathVariable UUID id, @RequestHeader(name = ACTOR, required = false) String actor) {
        administration.delete(id, actor);
        return ResponseEntity.noContent().build();
    }

    @ExceptionHandler(AccountRuleException.class)
    ResponseEntity<ProblemDetail> refused(AccountRuleException refused) {
        ProblemDetail problem = problemOf(refused);
        return ResponseEntity.status(problem.getStatus()).body(problem);
    }

    private static ProblemDetail problemOf(AccountRuleException refused) {
        ProblemDetail problem = problemDetail(HttpStatus.valueOf(refused.rule().status()), refused.rule().type(),
                refused.getMessage());
        if (refused.reason() != null) {
            problem.setProperty("reason", refused.reason());
        }
        return problem;
    }

    private AccountDto current(UUID id) {
        return queries.byId(id).orElseThrow(() -> new AccountRuleException(AccountRuleException.Rule.NOT_FOUND,
                "Account not found"));
    }

    static ResponseEntity<ProblemDetail> problem(HttpStatus status, String type, String detail) {
        return ResponseEntity.status(status).body(problemDetail(status, type, detail));
    }

    /** {@code type} {@code urn:rozklad:auth:<code>} and the same {@code code} as a property. */
    private static ProblemDetail problemDetail(HttpStatus status, String type, String detail) {
        ProblemDetail problem = ProblemDetail.forStatusAndDetail(status, detail);
        problem.setType(java.net.URI.create(PROBLEM_BASE + type));
        problem.setProperty("code", type);
        return problem;
    }

    /**
     * {@code PUT /{id}} ignores {@code id} in the body (the path has it); a batch item needs one. {@code enabled}
     * defaults to {@code true}.
     */
    record CreateRequest(UUID id, String username, String email, String displayName, Set<String> roles,
            String password, Boolean enabled) {

        AccountAdministration.NewAccount toNewAccount() {
            return new AccountAdministration.NewAccount(username, email, displayName, roles, password,
                    enabled == null || enabled);
        }

        @Override
        public String toString() {
            return "CreateRequest[id=" + id + ", username=" + username + ", email=" + email + ", password=***]";
        }
    }

    record BatchRequest(List<CreateRequest> accounts) {
    }

    /** {@code CREATED}, {@code EXISTING} (the id was there; nothing changed) or {@code REFUSED}. */
    enum Outcome { CREATED, EXISTING, REFUSED }

    /**
     * @param account the stored account ({@code null} when refused)
     * @param problem the refusal as a single create would answer it ({@code null} unless refused)
     */
    record BatchResult(UUID id, Outcome outcome, AccountDto account, ProblemDetail problem) {
    }

    record BatchResponse(List<BatchResult> results) {
    }

    record PasswordRequest(String password) {

        @Override
        public String toString() {
            return "PasswordRequest[password=***]";
        }
    }

    record EnableRequest(boolean clearRevocation) {
    }
}
