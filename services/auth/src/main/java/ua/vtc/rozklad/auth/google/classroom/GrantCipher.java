package ua.vtc.rozklad.auth.google.classroom;

import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.util.Base64;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import javax.crypto.Cipher;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;
import org.springframework.util.StringUtils;
import ua.vtc.rozklad.auth.config.AuthServerProperties;

/**
 * Seals Google refresh tokens at rest with AES-256-GCM. The stored value is a random 12-byte nonce followed by the
 * ciphertext and its tag; the account id is the associated data, so a sealed token copied into another account's
 * row does not open. Every row names the key that sealed it ({@link Sealed#keyId()}): a rotation keeps the previous
 * key for opening only.
 * <p>
 * Keys: {@code GOOGLE_CLASSROOM_TOKEN_KEY} (base64 of 32 bytes). A malformed key stops the start. With no key an
 * http issuer uses {@link #DEV_KEY_SEED} (development stands only); an https issuer switches the feature off
 * ({@link #available()} is false), and the development key itself is refused there.
 */
@Component
public class GrantCipher {

    /** Seed of the development key used when no key is configured and the issuer is http. */
    static final String DEV_KEY_SEED = "rozklad-dev-classroom-token-key-not-for-production";
    static final int KEY_BYTES = 32;
    private static final int NONCE_BYTES = 12;
    private static final int TAG_BITS = 128;
    private static final String TRANSFORMATION = "AES/GCM/NoPadding";
    private static final Logger log = LoggerFactory.getLogger(GrantCipher.class);

    private final SecureRandom random = new SecureRandom();
    /** The sealing key, or {@code null} when the feature is off. */
    private final Key current;
    /** Every key that may open a row, by id (the current one first). */
    private final Map<String, Key> openers = new LinkedHashMap<>();

    @Autowired
    public GrantCipher(ClassroomGrantProperties properties, AuthServerProperties server) {
        this(properties.tokenKey(), properties.previousTokenKey(), server.secure());
    }

    GrantCipher(String tokenKey, String previousTokenKey, boolean production) {
        byte[] devKey = sha256(DEV_KEY_SEED.getBytes(StandardCharsets.UTF_8));
        Key primary = null;
        if (StringUtils.hasText(tokenKey)) {
            primary = key(decode(tokenKey, "GOOGLE_CLASSROOM_TOKEN_KEY"));
        } else if (!production) {
            primary = key(devKey);
            log.warn("GOOGLE_CLASSROOM_TOKEN_KEY is empty: Classroom grants are sealed with the development key");
        }
        if (production && primary != null && MessageDigest.isEqual(primary.bytes(), devKey)) {
            throw new IllegalStateException("GOOGLE_CLASSROOM_TOKEN_KEY is the development key; auth refuses to start "
                    + "with an https issuer");
        }
        this.current = primary;
        if (primary != null) {
            openers.put(primary.id(), primary);
        }
        if (StringUtils.hasText(previousTokenKey)) {
            Key previous = key(decode(previousTokenKey, "GOOGLE_CLASSROOM_TOKEN_KEY_PREVIOUS"));
            openers.putIfAbsent(previous.id(), previous);
        }
    }

    /** False when there is no key to seal with (https issuer without {@code GOOGLE_CLASSROOM_TOKEN_KEY}). */
    public boolean available() {
        return current != null;
    }

    /** Encrypts {@code token} for {@code accountId} with the current key. */
    public Sealed seal(UUID accountId, String token) {
        if (current == null) {
            throw new IllegalStateException("no Classroom token key configured");
        }
        byte[] nonce = new byte[NONCE_BYTES];
        random.nextBytes(nonce);
        try {
            Cipher cipher = Cipher.getInstance(TRANSFORMATION);
            cipher.init(Cipher.ENCRYPT_MODE, current.secret(), new GCMParameterSpec(TAG_BITS, nonce));
            cipher.updateAAD(aad(accountId));
            byte[] encrypted = cipher.doFinal(token.getBytes(StandardCharsets.UTF_8));
            return new Sealed(current.id(), ByteBuffer.allocate(NONCE_BYTES + encrypted.length).put(nonce)
                    .put(encrypted).array());
        } catch (GeneralSecurityException failure) {
            throw new IllegalStateException("AES-GCM sealing failed", failure);
        }
    }

    /**
     * Decrypts a stored token; empty when its key is no longer configured or the value does not open (another
     * account's row, a corrupted value). The token itself is never part of an exception or a log line.
     */
    public Optional<String> open(UUID accountId, String keyId, byte[] sealed) {
        Key key = openers.get(keyId);
        if (key == null || sealed == null || sealed.length <= NONCE_BYTES) {
            return Optional.empty();
        }
        try {
            Cipher cipher = Cipher.getInstance(TRANSFORMATION);
            cipher.init(Cipher.DECRYPT_MODE, key.secret(), new GCMParameterSpec(TAG_BITS, sealed, 0, NONCE_BYTES));
            cipher.updateAAD(aad(accountId));
            byte[] plain = cipher.doFinal(sealed, NONCE_BYTES, sealed.length - NONCE_BYTES);
            return Optional.of(new String(plain, StandardCharsets.UTF_8));
        } catch (GeneralSecurityException doesNotOpen) {
            return Optional.empty();
        }
    }

    /** A sealed token and the id of the key that sealed it. */
    public record Sealed(String keyId, byte[] value) {
    }

    private record Key(String id, byte[] bytes, SecretKey secret) {
    }

    private static Key key(byte[] bytes) {
        String id = HexFormat.of().formatHex(sha256(bytes), 0, 8);
        return new Key(id, bytes, new SecretKeySpec(bytes, "AES"));
    }

    private static byte[] decode(String value, String name) {
        byte[] bytes;
        try {
            bytes = Base64.getDecoder().decode(value.strip());
        } catch (IllegalArgumentException malformed) {
            throw new IllegalStateException(name + " is not valid base64 (expected 32 random bytes, "
                    + "e.g. openssl rand -base64 32)");
        }
        if (bytes.length != KEY_BYTES) {
            throw new IllegalStateException(name + " must decode to exactly " + KEY_BYTES + " bytes");
        }
        return bytes;
    }

    private static byte[] aad(UUID accountId) {
        return ByteBuffer.allocate(16).putLong(accountId.getMostSignificantBits())
                .putLong(accountId.getLeastSignificantBits()).array();
    }

    private static byte[] sha256(byte[] value) {
        try {
            return MessageDigest.getInstance("SHA-256").digest(value);
        } catch (NoSuchAlgorithmException impossible) {
            throw new IllegalStateException(impossible);
        }
    }
}
