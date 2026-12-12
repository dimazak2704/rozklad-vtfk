package ua.vtc.rozklad.auth.session;

import java.util.UUID;

/**
 * Published by {@link SignInSessions#revokeOthers} after the account's other sign-in sessions ended («Вийти на інших
 * пристроях»). Listeners run in the caller's thread; a listener must not throw, since the sign-out has already
 * happened and its answer must not change.
 */
public record OtherSessionsRevoked(UUID accountId, int ended) {
}
