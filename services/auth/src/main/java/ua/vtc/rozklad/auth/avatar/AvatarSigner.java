package ua.vtc.rozklad.auth.avatar;

import java.nio.charset.StandardCharsets;
import java.security.InvalidKeyException;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayList;
import java.util.Base64;
import java.util.List;
import java.util.UUID;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;

/**
 * The signature of an avatar URL (ROADMAP §5.5): {@code base64url(HMAC-SHA256(key, "<accountId>:<version>"))}
 * without padding. Core's {@code AvatarUrls} computes the same value with the same key, so a URL core hands out is
 * accepted here; there is no expiry, the version changes instead. Two keys during a rotation: new URLs use the
 * current key, URLs signed with the previous one stay valid until it is removed.
 */
public final class AvatarSigner {

    private static final String ALGORITHM = "HmacSHA256";

    private final byte[] current;
    private final List<byte[]> accepted;

    public AvatarSigner(String currentKey, String previousKey) {
        this.current = keyBytes(currentKey);
        List<byte[]> keys = new ArrayList<>();
        if (current != null) {
            keys.add(current);
        }
        byte[] previous = keyBytes(previousKey);
        if (previous != null) {
            keys.add(previous);
        }
        this.accepted = List.copyOf(keys);
    }

    /** Whether a key is configured; without one no URL is signed and none is accepted. */
    public boolean enabled() {
        return current != null;
    }

    /** The signature with the current key, or {@code null} without a key. */
    public String sign(UUID accountId, long version) {
        return current == null ? null : signature(current, accountId, version);
    }

    /** Constant-time check against the current and the previous key. */
    public boolean verify(UUID accountId, long version, String signature) {
        if (signature == null || signature.isEmpty() || signature.length() > 64) {
            return false;
        }
        byte[] presented = signature.getBytes(StandardCharsets.US_ASCII);
        boolean valid = false;
        for (byte[] key : accepted) {
            // без раннього виходу: час перевірки не каже, який ключ підійшов
            valid |= MessageDigest.isEqual(signature(key, accountId, version).getBytes(StandardCharsets.US_ASCII),
                    presented);
        }
        return valid;
    }

    static String signature(byte[] key, UUID accountId, long version) {
        try {
            Mac mac = Mac.getInstance(ALGORITHM);
            mac.init(new SecretKeySpec(key, ALGORITHM));
            byte[] digest = mac.doFinal((accountId + ":" + version).getBytes(StandardCharsets.US_ASCII));
            return Base64.getUrlEncoder().withoutPadding().encodeToString(digest);
        } catch (NoSuchAlgorithmException | InvalidKeyException impossible) {
            throw new IllegalStateException("HmacSHA256 is not available", impossible);
        }
    }

    private static byte[] keyBytes(String key) {
        return key == null || key.isBlank() ? null : key.strip().getBytes(StandardCharsets.UTF_8);
    }
}
