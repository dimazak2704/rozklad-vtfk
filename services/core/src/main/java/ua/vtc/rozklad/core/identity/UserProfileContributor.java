package ua.vtc.rozklad.core.identity;

import ua.vtc.rozklad.core.shared.security.CurrentUser;

/**
 * SPI for modules that add their own facts about the caller to {@code GET /api/me} without {@code identity} knowing
 * them (identity is a coursework module and must not know students or curators). Implement it as a Spring bean in
 * the module's {@code internal} package, for example {@code contingent.internal.StudentProfileContributor} →
 * {@code extensions.student} or {@code curator.internal.CuratorProfileContributor} → {@code extensions.curatedGroups}.
 *
 * <p>Rules: each contributor owns exactly one key, unique across all contributors (a duplicate fails the request);
 * the call happens on every {@code /api/me} request, so keep it to one or two indexed queries; return
 * {@link ProfileContribution#absent(String)} when the caller has nothing under the key. Exceptions are not swallowed:
 * they fail {@code /api/me} like any other error.
 */
@FunctionalInterface
public interface UserProfileContributor {

    ProfileContribution contribute(CurrentUser user);
}
