package ua.vtc.rozklad.core.identity.internal;

import java.util.Locale;
import java.util.regex.Pattern;

/**
 * The technical username of an account that signs in by e-mail and never chose one: derived from the local part of
 * the address so that it satisfies the username rule of {@code auth} ({@code ^[a-z][a-z0-9._-]{2,49}$}). People
 * sign in with the e-mail; the username only has to exist and be unique.
 */
final class EmailUsernames {

    static final int MIN_LENGTH = 3;
    static final int MAX_LENGTH = 50;
    /** Prefix of a local part that does not start with a Latin letter or is too short. */
    static final String FALLBACK = "user";

    private static final Pattern NOT_ALLOWED = Pattern.compile("[^a-z0-9._-]");

    private EmailUsernames() {
    }

    /**
     * {@code Mykhailo.Krentsin+dispatcher@vtc.vn.ua} → {@code mykhailo.krentsin.dispatcher}: lower case, {@code +}
     * becomes {@code .}, other characters outside {@code [a-z0-9._-]} are dropped, {@code user} is put in front of a
     * part that does not start with a letter ({@code 2026@…} → {@code user2026}) or is shorter than three characters
     * ({@code ab@…} → {@code user.ab}), and the result is cut to 50 characters.
     */
    static String base(String email) {
        int at = email.lastIndexOf('@');
        String local = at < 0 ? email : email.substring(0, at);
        String cleaned = NOT_ALLOWED.matcher(local.toLowerCase(Locale.ROOT).replace('+', '.')).replaceAll("");
        if (cleaned.isEmpty() || !isLatinLetter(cleaned.charAt(0))) {
            cleaned = FALLBACK + cleaned;
        }
        if (cleaned.length() < MIN_LENGTH) {
            cleaned = FALLBACK + "." + cleaned;
        }
        return cut(cleaned, MAX_LENGTH);
    }

    /** The {@code attempt}-th candidate (from 1): the base itself, then {@code base-2}, {@code base-3}, … within 50. */
    static String candidate(String base, int attempt) {
        if (attempt <= 1) {
            return base;
        }
        String suffix = "-" + attempt;
        return cut(base, MAX_LENGTH - suffix.length()) + suffix;
    }

    private static boolean isLatinLetter(char c) {
        return c >= 'a' && c <= 'z';
    }

    private static String cut(String value, int max) {
        return value.length() <= max ? value : value.substring(0, max);
    }
}
