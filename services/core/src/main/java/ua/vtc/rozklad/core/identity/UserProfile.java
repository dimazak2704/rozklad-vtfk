package ua.vtc.rozklad.core.identity;

import com.fasterxml.jackson.annotation.JsonInclude;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import ua.vtc.rozklad.core.catalog.TeacherRef;

/**
 * {@code GET /api/me}: the caller from the access token and the teacher linked to the account.
 *
 * @param userId     account id ({@code sub})
 * @param roles      roles of the token, sorted
 * @param teacher    {@code null} when the account is not linked to a teacher (e.g. an admin)
 * @param extensions facts other modules add through {@link UserProfileContributor} (key → JSON value, in contributor
 *                   order); left out of the JSON when empty, so the coursework response is unchanged
 */
public record UserProfile(UUID userId, String username, List<String> roles, TeacherRef teacher,
                          @JsonInclude(JsonInclude.Include.NON_EMPTY) Map<String, Object> extensions) {

    public UserProfile {
        roles = List.copyOf(roles);
        extensions = extensions == null || extensions.isEmpty()
                ? Map.of()
                : Collections.unmodifiableMap(new LinkedHashMap<>(extensions));
    }

    public UserProfile(UUID userId, String username, List<String> roles, TeacherRef teacher) {
        this(userId, username, roles, teacher, Map.of());
    }

    /** This profile with {@code extensions} replacing the current ones. */
    public UserProfile withExtensions(Map<String, Object> extensions) {
        return new UserProfile(userId, username, roles, teacher, extensions);
    }
}
