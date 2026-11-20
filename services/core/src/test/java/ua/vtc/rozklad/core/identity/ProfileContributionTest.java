package ua.vtc.rozklad.core.identity;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatIllegalArgumentException;
import static org.assertj.core.api.Assertions.assertThatNullPointerException;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

/** {@link ProfileContribution} keys and the {@link UserProfile#extensions()} copy. */
class ProfileContributionTest {

    @ParameterizedTest
    @ValueSource(strings = {"student", "curatedGroups", "a", "x9"})
    void camelCaseKeysAreAccepted(String key) {
        assertThat(new ProfileContribution(key, 1).key()).isEqualTo(key);
    }

    @ParameterizedTest
    @ValueSource(strings = {"", " ", "Student", "curated-groups", "curated_groups", "9lives", "студент",
            "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"})
    void otherKeysAreRejected(String key) {
        assertThatIllegalArgumentException().isThrownBy(() -> new ProfileContribution(key, 1))
                .withMessageContaining("camelCase");
    }

    @Test
    void aNullKeyIsRejected() {
        assertThatNullPointerException().isThrownBy(() -> new ProfileContribution(null, 1));
    }

    @Test
    void absentHasNoValueButAnEmptyListIsPresent() {
        assertThat(ProfileContribution.absent("student").isPresent()).isFalse();
        assertThat(new ProfileContribution("curatedGroups", List.of()).isPresent()).isTrue();
    }

    @Test
    void extensionsAreAnUnmodifiableCopyThatKeepsOrder() {
        Map<String, Object> source = new LinkedHashMap<>();
        source.put("zeta", 1);
        source.put("alpha", 2);
        UserProfile profile = new UserProfile(UUID.randomUUID(), "u", List.of("TEACHER"), null)
                .withExtensions(source);
        source.put("late", 3);

        assertThat(profile.extensions().keySet()).containsExactly("zeta", "alpha");
        assertThatThrownBy(() -> profile.extensions().put("x", 1)).isInstanceOf(UnsupportedOperationException.class);
    }

    @Test
    void nullOrEmptyExtensionsBecomeAnEmptyMap() {
        assertThat(new UserProfile(UUID.randomUUID(), "u", List.of(), null, null).extensions()).isEmpty();
        assertThat(new UserProfile(UUID.randomUUID(), "u", List.of(), null, new HashMap<>()).extensions()).isEmpty();
    }
}
