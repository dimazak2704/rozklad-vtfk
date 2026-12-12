package ua.vtc.rozklad.auth.claim;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HexFormat;
import java.util.Locale;
import java.util.Optional;
import java.util.regex.Pattern;

/**
 * The text form of a claim code (ROADMAP §5.8): 10 characters of Crockford base32 (about 50 bits), printed as
 * {@code XXXXX-XXXXX}. What a person types is normalised the Crockford way (upper case, {@code O} → {@code 0},
 * {@code I}/{@code L} → {@code 1}, hyphens and spaces dropped) and stored only as SHA-256. Core implements the same
 * rule ({@code contingent.internal.claim.ClaimCode}); both sides test the same vector.
 */
public final class ClaimCodes {

    public static final int LENGTH = 10;
    /** The longest input worth normalising: the code with separators and stray spaces. */
    static final int MAX_INPUT = 40;
    private static final Pattern CODE = Pattern.compile("^[0-9A-HJKMNP-TV-Z]{10}$");
    private static final HexFormat HEX = HexFormat.of();

    private ClaimCodes() {
    }

    /** The canonical code, or empty when the input cannot be one. */
    public static Optional<String> normalise(String input) {
        if (input == null || input.length() > MAX_INPUT) {
            return Optional.empty();
        }
        StringBuilder out = new StringBuilder(LENGTH);
        for (char c : input.toUpperCase(Locale.ROOT).toCharArray()) {
            switch (c) {
                case '-', ' ', '\t', ' ' -> {
                    // роздільники, які люди переписують з папірця
                }
                case 'O' -> out.append('0');
                case 'I', 'L' -> out.append('1');
                default -> out.append(c);
            }
        }
        String code = out.toString();
        return CODE.matcher(code).matches() ? Optional.of(code) : Optional.empty();
    }

    /** SHA-256 of a canonical code. */
    public static byte[] hash(String canonical) {
        try {
            return MessageDigest.getInstance("SHA-256").digest(canonical.getBytes(StandardCharsets.US_ASCII));
        } catch (NoSuchAlgorithmException ex) {
            throw new IllegalStateException(ex);
        }
    }

    /** The 32 bytes of a lower-case hex SHA-256 as core sends it, or empty. */
    public static Optional<byte[]> parseHash(String hex) {
        if (hex == null || hex.length() != 64 || !hex.chars().allMatch(c -> c >= '0' && c <= '9' || c >= 'a' && c <= 'f')) {
            return Optional.empty();
        }
        return Optional.of(HEX.parseHex(hex));
    }
}
