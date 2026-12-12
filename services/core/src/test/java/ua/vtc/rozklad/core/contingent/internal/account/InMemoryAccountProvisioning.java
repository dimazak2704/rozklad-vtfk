package ua.vtc.rozklad.core.contingent.internal.account;

import java.util.ArrayList;
import java.util.Collection;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.web.ErrorResponseException;
import ua.vtc.rozklad.core.identity.AccountProvisioning;

/**
 * {@link AccountProvisioning} in memory, with the rules of {@code auth} that matter here: ids are idempotent, an
 * e-mail belongs to one account, disable/enable flip the flag. {@link #unavailable} makes every call fail with 503 like
 * an unreachable {@code auth}; the counters show how many accounts were created and how many calls were made.
 */
final class InMemoryAccountProvisioning implements AccountProvisioning {

    private record Stored(UUID id, String email, Set<String> roles, boolean enabled, boolean signedIn) {
    }

    private final Map<UUID, Stored> accounts = new LinkedHashMap<>();
    boolean unavailable;
    /** Runs inside {@link #ensureAccounts} before anything is created: a parallel admin acting meanwhile. */
    Runnable meanwhile = () -> { };
    int created;
    int calls;

    /** An account that exists in {@code auth} before the test (staff, another student, a lost link). */
    UUID put(String email, String... roles) {
        UUID id = UUID.randomUUID();
        accounts.put(id, new Stored(id, key(email), Set.of(roles), true, false));
        return id;
    }

    void signIn(UUID id) {
        Stored account = accounts.get(id);
        accounts.put(id, new Stored(id, account.email(), account.roles(), account.enabled(), true));
    }

    void forget(UUID id) {
        accounts.remove(id);
    }

    boolean exists(UUID id) {
        return accounts.containsKey(id);
    }

    int size() {
        return accounts.size();
    }

    @Override
    public synchronized List<Provisioned> ensureAccounts(List<AccountRequest> batch) {
        call();
        meanwhile.run();
        List<Provisioned> results = new ArrayList<>();
        for (AccountRequest request : batch) {
            Stored existing = accounts.get(request.accountId());
            if (existing != null) {
                results.add(new Provisioned(existing.id(), Outcome.EXISTING, state(existing), existing.roles(), null));
                continue;
            }
            boolean taken = accounts.values().stream().anyMatch(a -> a.email().equals(key(request.email())));
            if (taken) {
                results.add(new Provisioned(request.accountId(), Outcome.REFUSED, AccountState.NONE, Set.of(),
                        "email-taken"));
                continue;
            }
            Stored account = new Stored(request.accountId(), key(request.email()), Set.of(request.role()), true,
                    false);
            accounts.put(account.id(), account);
            created++;
            results.add(new Provisioned(account.id(), Outcome.CREATED, AccountState.GRANTED, account.roles(), null));
        }
        return results;
    }

    @Override
    public synchronized void disable(UUID accountId) {
        call();
        accounts.computeIfPresent(accountId, (id, a) -> new Stored(id, a.email(), a.roles(), false, a.signedIn()));
    }

    @Override
    public synchronized void enable(UUID accountId) {
        call();
        accounts.computeIfPresent(accountId, (id, a) -> new Stored(id, a.email(), a.roles(), true, a.signedIn()));
    }

    @Override
    public synchronized Map<UUID, AccountState> states(Collection<UUID> accountIds) {
        call();
        Map<UUID, AccountState> states = new LinkedHashMap<>();
        accountIds.forEach(id -> states.put(id, accounts.containsKey(id) ? state(accounts.get(id))
                : AccountState.NONE));
        return states;
    }

    @Override
    public synchronized Map<String, ExistingAccount> findByEmails(Collection<String> emails) {
        call();
        Map<String, ExistingAccount> found = new LinkedHashMap<>();
        for (String email : emails) {
            accounts.values().stream().filter(a -> a.email().equals(key(email))).findFirst()
                    .ifPresent(a -> found.put(key(email), new ExistingAccount(a.id(), a.roles(), state(a))));
        }
        return found;
    }

    AccountState state(UUID id) {
        Stored account = accounts.get(id);
        return account == null ? AccountState.NONE : state(account);
    }

    private static AccountState state(Stored account) {
        if (!account.enabled()) {
            return AccountState.DISABLED;
        }
        return account.signedIn() ? AccountState.SIGNED_IN : AccountState.GRANTED;
    }

    private void call() {
        calls++;
        if (unavailable) {
            throw new ErrorResponseException(HttpStatus.SERVICE_UNAVAILABLE,
                    ProblemDetail.forStatus(HttpStatus.SERVICE_UNAVAILABLE), null);
        }
    }

    private static String key(String email) {
        return email.strip().toLowerCase(Locale.ROOT);
    }
}
