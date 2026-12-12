package ua.vtc.rozklad.auth.avatar;

import java.time.Duration;
import java.util.UUID;
import org.springframework.http.CacheControl;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/**
 * {@code GET /avatars/{accountId}?v={version}&sig={hmac}} (the browser sees {@code /auth/avatars/…}): the photo when
 * the signature fits the id and version, the version is the current one and the photo is not hidden. Every other
 * case, a malformed id or version included, is the same empty 404, so a URL reveals nothing about an account. The
 * response may stay in the browser cache for a day: a new photo or a visibility change gets a new version.
 */
@RestController
class AvatarController {

    static final CacheControl CACHE = CacheControl.maxAge(Duration.ofDays(1)).cachePrivate();

    private final AvatarService avatars;

    AvatarController(AvatarService avatars) {
        this.avatars = avatars;
    }

    @GetMapping("/avatars/{accountId}")
    ResponseEntity<byte[]> avatar(@PathVariable String accountId, @RequestParam(name = "v", required = false) String v,
            @RequestParam(name = "sig", required = false) String sig) {
        UUID id = uuid(accountId);
        long version = version(v);
        if (id == null || version < 1) {
            return notFound();
        }
        return avatars.image(id, version, sig)
                .map(image -> ResponseEntity.ok()
                        .contentType(MediaType.IMAGE_JPEG)
                        .cacheControl(CACHE)
                        .eTag("\"" + version + "\"")
                        .header("Cross-Origin-Resource-Policy", "same-origin")
                        .header("Content-Security-Policy", "default-src 'none'")
                        .<byte[]>body(image))
                .orElseGet(AvatarController::notFound);
    }

    private static ResponseEntity<byte[]> notFound() {
        return ResponseEntity.status(404).cacheControl(CacheControl.noStore()).build();
    }

    private static UUID uuid(String value) {
        try {
            return value == null || value.length() != 36 ? null : UUID.fromString(value);
        } catch (IllegalArgumentException malformed) {
            return null;
        }
    }

    private static long version(String value) {
        if (value == null || value.isEmpty() || value.length() > 18) {
            return -1;
        }
        for (int i = 0; i < value.length(); i++) {
            if (value.charAt(i) < '0' || value.charAt(i) > '9') {
                return -1;
            }
        }
        return Long.parseLong(value);
    }
}
