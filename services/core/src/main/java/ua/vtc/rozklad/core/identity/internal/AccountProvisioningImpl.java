package ua.vtc.rozklad.core.identity.internal;

import java.util.ArrayList;
import java.util.Collection;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.function.Supplier;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.security.oauth2.core.OAuth2AuthorizationException;
import org.springframework.stereotype.Service;
import org.springframework.web.ErrorResponseException;
import org.springframework.web.client.ResourceAccessException;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientException;
import tools.jackson.databind.JsonNode;
import ua.vtc.rozklad.core.identity.AccountProvisioning;
import ua.vtc.rozklad.core.identity.internal.AuthServiceIdentityProvider.AccountJson;
import ua.vtc.rozklad.core.identity.internal.IdentityProvider.Account;
import ua.vtc.rozklad.core.identity.internal.IdentityProvider.AccountNotFoundException;
import ua.vtc.rozklad.core.identity.internal.IdentityProvider.IdentityProviderException;
import ua.vtc.rozklad.core.identity.internal.IdentityProvider.LastAdminException;

/**
 * {@link AccountProvisioning} over the internal accounts API of {@code auth}: the batch create
 * ({@code POST /accounts/batch}, up to {@value #BATCH_SIZE} accounts per request, each item its own transaction in
 * {@code auth}) and the reads and switches of {@link IdentityProvider}. A batch that timed out is sent once more:
 * the ids are chosen by the caller, so the retry only reports {@code EXISTING} for what the first try created.
 */
@Service
class AccountProvisioningImpl implements AccountProvisioning {

    /** {@code MAX_BATCH} of the internal API of {@code auth}. */
    static final int BATCH_SIZE = 200;
    private static final Logger log = LoggerFactory.getLogger(AccountProvisioningImpl.class);

    private final IdentityProvider identity;
    private final RestClient accounts;

    AccountProvisioningImpl(IdentityProvider identity, @Qualifier(AccountsApiConfig.REST_CLIENT) RestClient accounts) {
        this.identity = identity;
        this.accounts = accounts;
    }

    @Override
    public List<Provisioned> ensureAccounts(List<AccountRequest> batch) {
        List<Provisioned> results = new ArrayList<>(batch.size());
        for (int from = 0; from < batch.size(); from += BATCH_SIZE) {
            results.addAll(createChunk(batch.subList(from, Math.min(batch.size(), from + BATCH_SIZE))));
        }
        return results;
    }

    private List<Provisioned> createChunk(List<AccountRequest> chunk) {
        List<Map<String, Object>> items = chunk.stream().map(AccountProvisioningImpl::item).toList();
        Supplier<BatchResponse> post = () -> accounts.post().uri("/accounts/batch")
                .body(Map.of("accounts", items)).retrieve().body(BatchResponse.class);
        BatchResponse response;
        try {
            response = changing(post);
        } catch (ErrorResponseException unavailable) {
            if (!(unavailable.getCause() instanceof ResourceAccessException)) {
                throw unavailable;
            }
            // кожен елемент пакета ідемпотентний за id: повтор після тайм-ауту не створить другий обліковий запис
            log.warn("auth did not answer a batch of {} accounts; retrying once", chunk.size());
            response = changing(post);
        }
        Map<UUID, BatchResult> byId = new HashMap<>();
        if (response != null && response.results() != null) {
            response.results().forEach(result -> byId.put(result.id(), result));
        }
        List<Provisioned> outcomes = new ArrayList<>(chunk.size());
        for (AccountRequest request : chunk) {
            outcomes.add(outcome(request, byId.get(request.accountId())));
        }
        return outcomes;
    }

    private static Provisioned outcome(AccountRequest request, BatchResult result) {
        if (result == null || result.outcome() == null) {
            // auth зобов'язаний відповісти на кожен елемент; без відповіді стан невідомий — це збій, а не відмова
            throw IdentityProblems.identityChangeUnavailable(
                    new IllegalStateException("auth sent no result for account " + request.accountId()));
        }
        if (result.outcome() == Outcome.REFUSED) {
            return new Provisioned(request.accountId(), Outcome.REFUSED, AccountState.NONE, Set.of(),
                    problemCode(result.problem()));
        }
        Account stored = result.account() == null ? null : result.account().toAccount();
        Set<String> roles = stored == null ? Set.of(request.role()) : stored.roles();
        AccountState state = stored == null ? AccountState.GRANTED : stateOf(stored);
        if (!roles.contains(request.role())) {
            return new Provisioned(request.accountId(), Outcome.REFUSED, state, roles, Provisioned.ROLE_MISMATCH);
        }
        return new Provisioned(request.accountId(), result.outcome(), state, roles, null);
    }

    @Override
    public void disable(UUID accountId) {
        try {
            identity.revoke(accountId);
        } catch (AccountNotFoundException missing) {
            log.info("Account {} to disable does not exist in auth", accountId);
        } catch (LastAdminException lastAdmin) {
            throw IdentityProblems.accessConflict("LAST_ADMIN",
                    "Це останній адміністратор, який може увійти: його доступ вимкнути не можна.");
        } catch (IdentityProviderException unavailable) {
            throw IdentityProblems.identityChangeUnavailable(unavailable);
        }
    }

    @Override
    public void enable(UUID accountId) {
        try {
            identity.restore(accountId);
        } catch (AccountNotFoundException missing) {
            log.info("Account {} to enable does not exist in auth", accountId);
        } catch (IdentityProviderException unavailable) {
            throw IdentityProblems.identityChangeUnavailable(unavailable);
        }
    }

    @Override
    public Map<UUID, AccountState> states(Collection<UUID> accountIds) {
        Map<UUID, AccountState> states = new LinkedHashMap<>();
        accountIds.forEach(id -> states.put(id, AccountState.NONE));
        if (states.isEmpty()) {
            return states;
        }
        try {
            identity.findUsers(states.keySet()).forEach(account -> states.put(account.id(), stateOf(account)));
        } catch (IdentityProviderException unavailable) {
            throw IdentityProblems.identityLookupUnavailable(unavailable);
        }
        return states;
    }

    @Override
    public Map<String, ExistingAccount> findByEmails(Collection<String> emails) {
        Set<String> unique = new LinkedHashSet<>();
        emails.stream().filter(email -> email != null && !email.isBlank())
                .map(email -> email.strip().toLowerCase(Locale.ROOT)).forEach(unique::add);
        Map<String, ExistingAccount> found = new LinkedHashMap<>();
        try {
            for (String email : unique) {
                identity.findUserByEmail(email).ifPresent(account ->
                        found.put(email, new ExistingAccount(account.id(), account.roles(), stateOf(account))));
            }
        } catch (IdentityProviderException unavailable) {
            throw IdentityProblems.identityLookupUnavailable(unavailable);
        }
        return found;
    }

    /** Disabled wins; a recorded sign-in or a linked Google identity means the account has been used. */
    static AccountState stateOf(Account account) {
        if (!account.enabled()) {
            return AccountState.DISABLED;
        }
        return account.lastLoginAt() != null || account.googleLinked() ? AccountState.SIGNED_IN : AccountState.GRANTED;
    }

    private static Map<String, Object> item(AccountRequest request) {
        Map<String, Object> item = new LinkedHashMap<>();
        item.put("id", request.accountId());
        item.put("email", request.email());
        item.put("displayName", request.displayName());
        item.put("roles", List.of(request.role()));
        item.put("enabled", true);
        return item;
    }

    private static String problemCode(JsonNode problem) {
        if (problem == null || problem.isNull()) {
            return "unknown";
        }
        String code = problem.path("code").asString("");
        if (!code.isEmpty()) {
            return code;
        }
        String type = problem.path("type").asString("");
        return type.isEmpty() ? "unknown" : type.substring(type.lastIndexOf(':') + 1);
    }

    /** A write: a failed or unreachable {@code auth} is a 503 whose cause tells a timeout from an answer. */
    private static <T> T changing(Supplier<T> action) {
        try {
            return action.get();
        } catch (RestClientException | OAuth2AuthorizationException | IllegalStateException failed) {
            throw IdentityProblems.identityChangeUnavailable(failed);
        }
    }

    /** The answer of {@code POST /accounts/batch}; unknown fields are ignored. */
    record BatchResponse(List<BatchResult> results) {
    }

    record BatchResult(UUID id, Outcome outcome, AccountJson account, JsonNode problem) {
    }
}
