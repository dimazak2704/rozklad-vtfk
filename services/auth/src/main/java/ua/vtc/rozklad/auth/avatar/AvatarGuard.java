package ua.vtc.rozklad.auth.avatar;

import java.util.ArrayList;
import java.util.List;
import org.springframework.beans.factory.InitializingBean;
import org.springframework.stereotype.Component;
import ua.vtc.rozklad.auth.config.AuthServerProperties;

/**
 * The production rules of the avatar settings, beside {@code ProdGuard} and active under the same condition (an
 * https issuer outside the LAN development stand): a real URL key (not the development value, at least
 * {@value #MIN_KEY_LENGTH} characters, since anyone holding it can open every photo), fetches over https and only
 * from Google's picture host.
 */
@Component
class AvatarGuard implements InitializingBean {

    static final int MIN_KEY_LENGTH = 32;

    private final AvatarProperties avatars;
    private final AuthServerProperties server;

    AvatarGuard(AvatarProperties avatars, AuthServerProperties server) {
        this.avatars = avatars;
        this.server = server;
    }

    @Override
    public void afterPropertiesSet() {
        List<String> violations = violations(avatars, server.secure());
        if (!violations.isEmpty()) {
            throw new IllegalStateException("auth refuses to start with an https issuer:\n - "
                    + String.join("\n - ", violations));
        }
    }

    static List<String> violations(AvatarProperties avatars, boolean production) {
        List<String> violations = new ArrayList<>();
        if (!production) {
            return violations;
        }
        checkKey(violations, "AVATAR_URL_KEY", avatars.urlKey(), true);
        checkKey(violations, "AVATAR_URL_KEY_PREVIOUS", avatars.previousUrlKey(), false);
        if (!avatars.requireHttps()) {
            violations.add("app.auth.avatars.require-https is off (plain http picture downloads are for tests only)");
        }
        if (!List.of(AvatarProperties.GOOGLE_HOST).equals(avatars.allowedHosts())) {
            violations.add("app.auth.avatars.allowed-hosts must be exactly " + AvatarProperties.GOOGLE_HOST);
        }
        return violations;
    }

    private static void checkKey(List<String> violations, String name, String key, boolean required) {
        if (key == null || key.isBlank()) {
            if (required) {
                violations.add(name + " is not set (core and auth sign avatar URLs with it)");
            }
            return;
        }
        if (AvatarProperties.DEV_URL_KEY.equals(key.strip())) {
            violations.add(name + " is the development value");
        } else if (key.strip().length() < MIN_KEY_LENGTH) {
            violations.add(name + " is shorter than " + MIN_KEY_LENGTH + " characters");
        }
    }
}
