package ua.vtc.rozklad.core.assist.internal.masking;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.Base64;
import java.util.Collection;
import java.util.HexFormat;
import java.util.List;
import java.util.TreeSet;

/**
 * The hashed deny-list of one request (ROADMAP §5.7): the importer guard learns which words are roster names without
 * learning the names. {@code hash = lower-case hex of the first 16 bytes of SHA-256(UTF-8(salt + ":" + form))},
 * where {@code form} is the {@link NameText} normal form of a word and {@code salt} the string sent with the request.
 * The list is sorted, so its order says nothing about the roster.
 */
public final class RosterHashes {

    static final int HASH_BYTES = 16;
    private static final SecureRandom RANDOM = new SecureRandom();

    private RosterHashes() {
    }

    /** A fresh salt: 16 random bytes, base64url without padding. */
    public static String newSalt() {
        byte[] bytes = new byte[16];
        RANDOM.nextBytes(bytes);
        return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
    }

    public static List<String> of(String salt, Collection<String> normalizedForms) {
        MessageDigest sha256 = sha256();
        TreeSet<String> hashes = new TreeSet<>();
        for (String form : normalizedForms) {
            hashes.add(hash(sha256, salt, form));
        }
        return new ArrayList<>(hashes);
    }

    /** One hash, as the importer guard computes it for a payload word. */
    public static String hash(String salt, String normalizedForm) {
        return hash(sha256(), salt, normalizedForm);
    }

    private static String hash(MessageDigest sha256, String salt, String form) {
        sha256.reset();
        byte[] digest = sha256.digest((salt + ":" + form).getBytes(StandardCharsets.UTF_8));
        return HexFormat.of().formatHex(digest, 0, HASH_BYTES);
    }

    private static MessageDigest sha256() {
        try {
            return MessageDigest.getInstance("SHA-256");
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException("SHA-256 is part of every JDK", e);
        }
    }
}
