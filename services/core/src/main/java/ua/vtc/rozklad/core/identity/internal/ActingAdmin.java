package ua.vtc.rozklad.core.identity.internal;

import java.util.Optional;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;
import ua.vtc.rozklad.core.identity.internal.IdentityProvider.Account;
import ua.vtc.rozklad.core.identity.internal.IdentityProvider.IdentityProviderException;
import ua.vtc.rozklad.core.shared.security.CurrentUser;
import ua.vtc.rozklad.core.shared.security.Roles;

/**
 * Asks {@code auth} whether the caller is still an admin. An access token lives until it expires, so an admin whose
 * access was revoked or whose role was removed still holds one with the role ADMIN for some minutes. With it he could
 * undo the decision for good: restore himself, grant ADMIN to another address, take a password link of another admin.
 * Every change of access, invites and teacher account links calls {@link #require} first; reads do not.
 */
@Component
public class ActingAdmin {

    private static final Logger log = LoggerFactory.getLogger(ActingAdmin.class);

    private final IdentityProvider identityProvider;

    ActingAdmin(IdentityProvider identityProvider) {
        this.identityProvider = identityProvider;
    }

    /**
     * @throws org.springframework.web.ErrorResponseException 403 when the caller's account is gone, disabled or no
     *                                                        longer ADMIN; 503 sign-in service down
     */
    public void require(CurrentUser caller) {
        Optional<Account> account;
        try {
            account = caller.id() == null ? Optional.empty() : identityProvider.findUser(caller.id());
        } catch (IdentityProviderException unavailable) {
            throw IdentityProblems.identityLookupUnavailable(unavailable);
        }
        if (account.filter(found -> found.enabled() && found.roles().contains(Roles.ADMIN)).isEmpty()) {
            log.warn("Change of access refused: account {} is not an enabled admin any more", caller.id());
            throw IdentityProblems.accessChanged();
        }
    }
}
