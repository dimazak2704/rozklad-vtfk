package ua.vtc.rozklad.core.contingent.internal.claim;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.util.HexFormat;

/**
 * Claim codes (ROADMAP §5.8): 10 characters of Crockford base32 from {@link SecureRandom} (50 bits), printed as
 * {@code XXXXX-XXXXX}, stored and sent to auth only as SHA-256 of the canonical form. Auth normalises what people
 * type the same way ({@code auth.claim.ClaimCodes}); both test the same vector.
 */
public final class ClaimCode {

    static final String ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
    public static final int LENGTH = 10;
    private static final SecureRandom RANDOM = new SecureRandom();

    private ClaimCode() {
    }

    /** A new canonical code. */
    public static String generate() {
        StringBuilder out = new StringBuilder(LENGTH);
        for (int i = 0; i < LENGTH; i++) {
            out.append(ALPHABET.charAt(RANDOM.nextInt(ALPHABET.length())));
        }
        return out.toString();
    }

    /** {@code 7KD2M-QX4PA}: how the slip prints it. */
    public static String formatted(String code) {
        return code.substring(0, 5) + "-" + code.substring(5);
    }

    public static byte[] hash(String code) {
        try {
            return MessageDigest.getInstance("SHA-256").digest(code.getBytes(StandardCharsets.US_ASCII));
        } catch (NoSuchAlgorithmException ex) {
            throw new IllegalStateException(ex);
        }
    }

    /** The lower-case hex form auth expects. */
    public static String hex(byte[] hash) {
        return HexFormat.of().formatHex(hash);
    }
}
