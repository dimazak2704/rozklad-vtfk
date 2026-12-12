package ua.vtc.rozklad.auth.avatar;

import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.NotNull;
import java.time.Duration;
import java.util.List;
import java.util.Locale;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;
import org.springframework.util.unit.DataSize;
import org.springframework.validation.annotation.Validated;

/**
 * {@code app.auth.avatars.*} (ROADMAP §5.5).
 *
 * @param urlKey             HMAC key of avatar URLs ({@code AVATAR_URL_KEY}); core signs with the same value. Empty:
 *                           {@link #DEV_URL_KEY} with an http issuer, avatars off with an https one; the development
 *                           value or a short key with an https issuer stops the start ({@link AvatarGuard})
 * @param previousUrlKey     the key before a rotation ({@code AVATAR_URL_KEY_PREVIOUS}), still accepted, or empty
 * @param allowedHosts       hosts a Google picture may be fetched from: the host itself or any subdomain
 *                           (production: only {@code googleusercontent.com})
 * @param requireHttps       fetch over https only (tests switch it off for a loopback image server)
 * @param maxBytes           the largest picture accepted from Google
 * @param timeout            the whole fetch, connection to the last byte
 * @param size               the side of the stored square JPEG in pixels
 * @param maxSourceDimension a larger source image is refused before decoding (decompression bombs)
 */
@Validated
@ConfigurationProperties("app.auth.avatars")
public record AvatarProperties(
        String urlKey,
        String previousUrlKey,
        @NotEmpty @DefaultValue("googleusercontent.com") List<String> allowedHosts,
        @DefaultValue("true") boolean requireHttps,
        @NotNull @DefaultValue("512KB") DataSize maxBytes,
        @NotNull @DefaultValue("2s") Duration timeout,
        @Min(32) @Max(1024) @DefaultValue("256") int size,
        @Min(256) @Max(8192) @DefaultValue("4096") int maxSourceDimension) {

    /** The key of the development stand when {@code AVATAR_URL_KEY} is empty (core's default too); never in production. */
    public static final String DEV_URL_KEY = "rozklad-dev-avatar-url-key-not-for-production";
    /** The only picture host of production. */
    public static final String GOOGLE_HOST = "googleusercontent.com";

    public AvatarProperties {
        allowedHosts = allowedHosts == null ? List.of()
                : allowedHosts.stream().map(host -> host.strip().toLowerCase(Locale.ROOT))
                        .filter(host -> !host.isEmpty()).toList();
    }
}
