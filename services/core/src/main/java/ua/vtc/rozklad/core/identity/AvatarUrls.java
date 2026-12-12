package ua.vtc.rozklad.core.identity;

import java.util.Collection;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

/**
 * Signed avatar URLs of accounts (diploma P-02, ROADMAP §5.5, DEC-08): {@code /auth/avatars/{accountId}?v&sig},
 * served by {@code auth} from its own cache of the Google photo. The URL is the access grant, so a caller asks for it
 * only after its own access check: the account itself, the teachers of a student's gradebooks (roster), the
 * student's curator, an admin. Accounts without a photo, with a hidden photo or unknown to {@code auth} are absent
 * from the result; the client then shows initials. An unreachable {@code auth} never fails the caller: the
 * accounts it could not ask about are absent too.
 */
public interface AvatarUrls {

    /** The URLs of the accounts with a visible photo, keyed by account id; {@code null} ids are ignored. */
    Map<UUID, String> urlsFor(Collection<UUID> accountIds);

    /** The URL of one account's visible photo. */
    default Optional<String> urlFor(UUID accountId) {
        return accountId == null ? Optional.empty()
                : Optional.ofNullable(urlsFor(java.util.List.of(accountId)).get(accountId));
    }
}
