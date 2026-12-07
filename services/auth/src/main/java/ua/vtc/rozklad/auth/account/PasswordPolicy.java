package ua.vtc.rozklad.auth.account;

import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStreamReader;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.util.HashSet;
import java.util.Locale;
import java.util.Optional;
import java.util.Set;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.core.io.ClassPathResource;
import org.springframework.stereotype.Component;
import ua.vtc.rozklad.auth.config.AuthServerProperties;

/**
 * Password rules (OWASP ASVS 2.1): at least {@code min-length} (8) characters, at most 64 characters and
 * 72 UTF-8 bytes (BCrypt ignores the rest), at least one letter (any script, Cyrillic too), one digit and one
 * symbol (neither a letter, a digit nor a space), without the username or the e-mail's local part in it, not a
 * common password, and its letters must not spell only a word of this college or service or the letters of a
 * common password ({@code Qwerty2026!}, {@code Sunshine-1}): digits and punctuation around a guessable word do
 * not make it strong. It applies
 * only when a password is set: stored passwords keep working at sign-in. The internal API, self-service, the
 * bootstrap and the prod demo seed use it; core maps the reason to Ukrainian text.
 */
@Component
public class PasswordPolicy {

    public static final int MAX_LENGTH = 64;
    public static final int MAX_BYTES = 72;

    /** Shorter names are too likely to occur in an unrelated password by chance. */
    static final int MIN_CONTAINED = 4;
    /**
     * Words of this service and college: a password made of one of them plus digits and punctuation is refused
     * ({@code Rozklad2026!}, {@code ВТФК_2025}, {@code vtc.vn.ua2025}).
     */
    private static final Set<String> CONTEXT_WORDS = Set.of("rozklad", "розклад", "vtc", "vtcvnua", "vtfk", "втфк",
            "vtfc", "rozkladvtfk", "розкладвтфк", "koledzh", "kolledzh", "college", "коледж", "vinnytsia", "vinnitsa",
            "вінниця", "password", "parol", "пароль", "admin", "адмін", "teacher", "викладач");

    private final int minLength;
    private final Set<String> common;
    /** The letters of the common passwords ({@code qwerty}, {@code sunshine}, {@code qazwsx}) of {@link #MIN_CONTAINED}+ letters. */
    private final Set<String> commonWords;

    @Autowired
    public PasswordPolicy(AuthServerProperties properties) {
        this(properties.password().minLength(), loadCommon());
    }

    PasswordPolicy(int minLength, Set<String> common) {
        this.minLength = minLength;
        this.common = common;
        Set<String> words = new HashSet<>();
        for (String value : common) {
            String word = letters(value);
            if (word.codePointCount(0, word.length()) >= MIN_CONTAINED) {
                words.add(word);
            }
        }
        this.commonWords = Set.copyOf(words);
    }

    /** The reason the password is rejected, or empty when it is acceptable. */
    public Optional<Reason> check(String password, String username, String email) {
        if (password == null || password.codePointCount(0, password.length()) < minLength) {
            return Optional.of(Reason.TOO_SHORT);
        }
        if (password.codePointCount(0, password.length()) > MAX_LENGTH
                || password.getBytes(StandardCharsets.UTF_8).length > MAX_BYTES) {
            return Optional.of(Reason.TOO_LONG);
        }
        if (password.codePoints().noneMatch(Character::isLetter)) {
            return Optional.of(Reason.MISSING_LETTER);
        }
        if (password.codePoints().noneMatch(Character::isDigit)) {
            return Optional.of(Reason.MISSING_DIGIT);
        }
        if (password.codePoints().noneMatch(PasswordPolicy::isSymbol)) {
            return Optional.of(Reason.MISSING_SYMBOL);
        }
        String lower = password.toLowerCase(Locale.ROOT);
        if (username != null && contains(lower, username.trim().toLowerCase(Locale.ROOT))) {
            return Optional.of(Reason.SAME_AS_USERNAME);
        }
        if (email != null && (lower.equals(email.trim().toLowerCase(Locale.ROOT))
                || contains(lower, localPart(email)))) {
            return Optional.of(Reason.SAME_AS_EMAIL);
        }
        String letters = letters(lower);
        if (common.contains(lower) || CONTEXT_WORDS.contains(letters) || commonWords.contains(letters)) {
            return Optional.of(Reason.TOO_COMMON);
        }
        return Optional.empty();
    }

    /**
     * The password equals the name, or contains a name of {@link #MIN_CONTAINED} characters or more
     * ({@code Krentsin2025!} for {@code krentsin}): such a password falls to a targeted list within the guessing
     * budget of the lockout (NIST SP 800-63B, context-specific words).
     */
    private static boolean contains(String password, String name) {
        return !name.isEmpty() && (password.equals(name) || name.length() >= MIN_CONTAINED && password.contains(name));
    }

    /**
     * Neither a letter, a digit, a space nor a control character: {@code -}, {@code !}, {@code №}, {@code _}, an
     * emoji. The web form checks the same with {@code [^\p{L}\p{Nd}\s\p{Cc}]}.
     */
    static boolean isSymbol(int codePoint) {
        return !Character.isLetter(codePoint) && !Character.isDigit(codePoint) && !Character.isWhitespace(codePoint)
                && !Character.isSpaceChar(codePoint) && !Character.isISOControl(codePoint);
    }

    /** The letters of a password: {@code Vtc.vn.ua2025} → {@code vtcvnua}. */
    private static String letters(String lower) {
        StringBuilder result = new StringBuilder();
        lower.codePoints().filter(Character::isLetter).forEach(result::appendCodePoint);
        return result.toString();
    }

    public int minLength() {
        return minLength;
    }

    private static String localPart(String email) {
        int at = email.indexOf('@');
        return (at > 0 ? email.substring(0, at) : email).trim().toLowerCase(Locale.ROOT);
    }

    private static Set<String> loadCommon() {
        var resource = new ClassPathResource("auth/common-passwords.txt");
        Set<String> result = new HashSet<>();
        try (var reader = new BufferedReader(new InputStreamReader(resource.getInputStream(), StandardCharsets.UTF_8))) {
            String line;
            while ((line = reader.readLine()) != null) {
                String value = line.strip();
                if (!value.isEmpty() && !value.startsWith("#")) {
                    result.add(value.toLowerCase(Locale.ROOT));
                }
            }
        } catch (IOException ex) {
            throw new UncheckedIOException("cannot read auth/common-passwords.txt", ex);
        }
        return Set.copyOf(result);
    }

    /** Stable codes of the internal API ({@code password-rejected} problem, field {@code reason}). */
    public enum Reason {
        TOO_SHORT("too-short"),
        TOO_LONG("too-long"),
        MISSING_LETTER("missing-letter"),
        MISSING_DIGIT("missing-digit"),
        MISSING_SYMBOL("missing-symbol"),
        SAME_AS_USERNAME("same-as-username"),
        SAME_AS_EMAIL("same-as-email"),
        TOO_COMMON("too-common");

        private final String code;

        Reason(String code) {
            this.code = code;
        }

        public String code() {
            return code;
        }
    }
}
