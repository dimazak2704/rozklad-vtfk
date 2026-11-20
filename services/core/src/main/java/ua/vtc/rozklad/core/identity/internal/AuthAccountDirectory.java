package ua.vtc.rozklad.core.identity.internal;

import java.util.Optional;
import java.util.UUID;
import org.springframework.stereotype.Service;
import ua.vtc.rozklad.core.identity.AccountDirectory;
import ua.vtc.rozklad.core.identity.internal.IdentityProvider.IdentityProviderException;

/** {@link AccountDirectory} over the accounts API of {@code auth}; an unreachable {@code auth} is a 503. */
@Service
class AuthAccountDirectory implements AccountDirectory {

    private final IdentityProvider identityProvider;

    AuthAccountDirectory(IdentityProvider identityProvider) {
        this.identityProvider = identityProvider;
    }

    @Override
    public Optional<AccountSummary> find(UUID accountId) {
        try {
            return identityProvider.findUser(accountId)
                    .map(account -> new AccountSummary(account.id(), account.roles(), account.enabled()));
        } catch (IdentityProviderException unavailable) {
            throw IdentityProblems.identityLookupUnavailable(unavailable);
        }
    }
}
