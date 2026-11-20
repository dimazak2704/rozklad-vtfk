package ua.vtc.rozklad.core.identity.web;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;
import ua.vtc.rozklad.core.identity.CurrentUserService;
import ua.vtc.rozklad.core.identity.ProfileContribution;
import ua.vtc.rozklad.core.identity.UserProfile;
import ua.vtc.rozklad.core.identity.UserProfileContributor;
import ua.vtc.rozklad.core.shared.security.CurrentUser;

/**
 * {@code GET /api/me}: who am I, which teacher is my account, plus the {@code extensions} other modules contribute
 * ({@link UserProfileContributor}, in {@code @Order} order). Access is decided by {@code SecurityConfig}.
 */
@RestController
class MeController {

    private final CurrentUserService currentUser;
    private final List<UserProfileContributor> contributors;

    MeController(CurrentUserService currentUser, ObjectProvider<UserProfileContributor> contributors) {
        this.currentUser = currentUser;
        this.contributors = contributors.orderedStream().toList();
    }

    @GetMapping("/api/me")
    UserProfile me() {
        UserProfile profile = currentUser.profile();
        if (contributors.isEmpty()) {
            return profile;
        }
        return profile.withExtensions(extensionsOf(currentUser.require()));
    }

    private Map<String, Object> extensionsOf(CurrentUser user) {
        Map<String, Object> extensions = new LinkedHashMap<>();
        Map<String, UserProfileContributor> owners = new LinkedHashMap<>();
        for (UserProfileContributor contributor : contributors) {
            ProfileContribution contribution = contributor.contribute(user);
            if (contribution == null) {
                throw new IllegalStateException(contributor.getClass().getName()
                        + " returned null; return ProfileContribution.absent(key) instead");
            }
            UserProfileContributor owner = owners.putIfAbsent(contribution.key(), contributor);
            if (owner != null) {
                throw new IllegalStateException("Profile extension key '" + contribution.key()
                        + "' is contributed by both " + owner.getClass().getName() + " and "
                        + contributor.getClass().getName());
            }
            if (contribution.isPresent()) {
                extensions.put(contribution.key(), contribution.value());
            }
        }
        return extensions;
    }
}
