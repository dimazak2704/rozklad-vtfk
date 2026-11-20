package ua.vtc.rozklad.core.identity;

import java.util.Objects;
import java.util.regex.Pattern;

/**
 * One entry of {@link UserProfile#extensions()}: a top-level JSON key of {@code GET /api/me} that another module adds
 * through a {@link UserProfileContributor}. The value must serialize to JSON (records, lists, maps, strings, numbers);
 * a {@code null} value means «nothing to add for this caller» and leaves the key out of the response.
 *
 * @param key   camelCase identifier, for example {@code student} or {@code curatedGroups}
 * @param value the JSON value, or {@code null} when the module has nothing to say about the caller
 */
public record ProfileContribution(String key, Object value) {

    private static final Pattern KEY = Pattern.compile("[a-z][A-Za-z0-9]{0,63}");

    public ProfileContribution {
        Objects.requireNonNull(key, "key");
        if (!KEY.matcher(key).matches()) {
            throw new IllegalArgumentException("Profile extension key must be camelCase [a-z][A-Za-z0-9]{0,63}: "
                    + key);
        }
    }

    /** No contribution for this caller (for example a teacher asked by the student contributor). */
    public static ProfileContribution absent(String key) {
        return new ProfileContribution(key, null);
    }

    public boolean isPresent() {
        return value != null;
    }
}
