package ua.vtc.rozklad.auth.avatar;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Duration;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.springframework.util.unit.DataSize;

/** Production refuses the development key, short keys, plain http and other picture hosts. */
class AvatarGuardTest {

    private static final String GOOD = "0123456789abcdef0123456789abcdef-production";

    @Test
    void developmentNeedsNothing() {
        assertThat(AvatarGuard.violations(properties(AvatarProperties.DEV_URL_KEY, null, List.of("127.0.0.1"), false),
                false)).isEmpty();
    }

    @Test
    void aCorrectProductionConfigurationPasses() {
        assertThat(AvatarGuard.violations(properties(GOOD, null, List.of("googleusercontent.com"), true), true))
                .isEmpty();
    }

    @Test
    void productionListsEveryViolation() {
        assertThat(AvatarGuard.violations(properties(AvatarProperties.DEV_URL_KEY, "short",
                List.of("googleusercontent.com", "127.0.0.1"), false), true))
                .containsExactly("AVATAR_URL_KEY is the development value",
                        "AVATAR_URL_KEY_PREVIOUS is shorter than 32 characters",
                        "app.auth.avatars.require-https is off (plain http picture downloads are for tests only)",
                        "app.auth.avatars.allowed-hosts must be exactly googleusercontent.com");
        // no key: avatars are off, which production may choose
        assertThat(AvatarGuard.violations(properties("", null, List.of("googleusercontent.com"), true), true))
                .isEmpty();
    }

    @Test
    void withoutAKeyDevelopmentSignsWithTheSharedDevelopmentKeyAndProductionSignsNothing() {
        assertThat(AvatarConfig.effectiveKey(null, false)).isEqualTo(AvatarProperties.DEV_URL_KEY);
        assertThat(AvatarConfig.effectiveKey(" ", true)).isNull();
        assertThat(AvatarConfig.effectiveKey(GOOD, true)).isEqualTo(GOOD);
    }

    private static AvatarProperties properties(String key, String previous, List<String> hosts, boolean https) {
        return new AvatarProperties(key, previous, hosts, https, DataSize.ofKilobytes(512), Duration.ofSeconds(2),
                256, 4096);
    }
}
