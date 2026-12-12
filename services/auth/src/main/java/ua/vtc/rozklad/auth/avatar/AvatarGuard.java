package ua.vtc.rozklad.auth.avatar;

import java.util.ArrayList;
import java.util.List;
import org.springframework.beans.factory.InitializingBean;
import org.springframework.stereotype.Component;
import ua.vtc.rozklad.auth.config.AuthServerProperties;

/**
 * The production rules of the avatar settings, beside {@code ProdGuard} and active under the same condition (an
 * https issuer outside the LAN development stand): a URL key that is not the development value and has at least
 * {@value #MIN_KEY_LENGTH} characters (anyone holding it can open every photo), fetches over https and only from
 * Google's picture host. No key at all is allowed: avatars are then simply off ({@link AvatarConfig}).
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
        checkKey(violations, "AVATAR_URL_KEY", avatars.urlKey());
        checkKey(violations, "AVATAR_URL_KEY_PREVIOUS", avatars.previousUrlKey());
        if (!avatars.requireHttps()) {
            violations.add("app.auth.avatars.require-https is off (plain http picture downloads are for tests only)");
        }
        if (!List.of(AvatarProperties.GOOGLE_HOST).equals(avatars.allowedHosts())) {
            violations.add("app.auth.avatars.allowed-hosts must be exactly " + AvatarProperties.GOOGLE_HOST);
        }
        return violations;
    }

    private static void checkKey(List<String> violations, String name, String key) {
        if (key == null || key.isBlank()) {
            return;
        }
        if (AvatarProperties.DEV_URL_KEY.equals(key.strip())) {
            violations.add(name + " is the development value");
        } else if (key.strip().length() < MIN_KEY_LENGTH) {
            violations.add(name + " is shorter than " + MIN_KEY_LENGTH + " characters");
        }
    }
}
