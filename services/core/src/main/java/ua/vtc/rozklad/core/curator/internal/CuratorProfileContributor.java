package ua.vtc.rozklad.core.curator.internal;

import java.util.List;
import java.util.UUID;
import org.springframework.core.annotation.Order;
import org.springframework.stereotype.Component;
import ua.vtc.rozklad.core.curator.CuratedGroup;
import ua.vtc.rozklad.core.identity.ProfileContribution;
import ua.vtc.rozklad.core.identity.UserProfileContributor;
import ua.vtc.rozklad.core.shared.security.CurrentUser;

/**
 * {@code extensions.curatedGroups = [{id, code}]} of {@code GET /api/me} (ROADMAP §5.2): the active groups curated by
 * the teacher linked to the caller's account, by code. The web shows «Моя група» with {@code nav.when} on it. One
 * statement for staff; students and services get no key and cost no query. An admin sees only the groups they curate
 * themselves (the admin opens other groups from the admin pages).
 */
@Component
@Order(20)
class CuratorProfileContributor implements UserProfileContributor {

    static final String KEY = "curatedGroups";

    private final CuratorQueriesService queries;

    CuratorProfileContributor(CuratorQueriesService queries) {
        this.queries = queries;
    }

    @Override
    public ProfileContribution contribute(CurrentUser user) {
        if (user.id() == null || !(user.isTeacher() || user.isAdmin())) {
            return ProfileContribution.absent(KEY);
        }
        List<CuratedGroup> groups = queries.curatedGroupsOfAccount(user.id());
        return groups.isEmpty() ? ProfileContribution.absent(KEY)
                : new ProfileContribution(KEY, groups.stream().map(g -> new GroupLink(g.id(), g.code())).toList());
    }

    /** One entry of {@code extensions.curatedGroups}. */
    public record GroupLink(UUID id, String code) {
    }
}
