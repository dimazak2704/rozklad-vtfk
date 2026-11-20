package ua.vtc.rozklad.core.assist.internal.masking;

import java.text.Normalizer;
import java.util.Locale;

/**
 * Normal form of a word for name matching and for the hashed deny-list: NFC, Ukrainian lower case, every apostrophe
 * look-alike as U+0027 and, in a word that mixes scripts, Latin look-alike letters as Cyrillic ones («Kовальчук»
 * with a Latin K is the same surname). The importer guard hashes payload words the same way.
 */
public final class NameText {

    static final Locale UKRAINIAN = Locale.forLanguageTag("uk");

    /** Apostrophes people type in Ukrainian names: ’ ʼ ` ‘ ′ ʹ and the plain one. */
    private static final String APOSTROPHES = "'’ʼ`‘′ʹ";
    /** Latin letters that look like Cyrillic ones, lower case (after {@link String#toLowerCase}). */
    private static final String LATIN = "aceiopxykmthbj";
    private static final String CYRILLIC = "асеіорхукмтнвј";

    private NameText() {
    }

    /** {@code true} for a character that may be part of a name word (a letter or an apostrophe). */
    public static boolean isNameChar(char c) {
        return Character.isLetter(c) || APOSTROPHES.indexOf(c) >= 0;
    }

    public static boolean isApostrophe(char c) {
        return APOSTROPHES.indexOf(c) >= 0;
    }

    /** The normal form of one word (no spaces expected); {@code null} stays {@code null}. */
    public static String normalize(String word) {
        if (word == null) {
            return null;
        }
        String lower = Normalizer.normalize(word, Normalizer.Form.NFC).toLowerCase(UKRAINIAN);
        StringBuilder out = new StringBuilder(lower.length());
        boolean cyrillic = false;
        boolean latin = false;
        for (int i = 0; i < lower.length(); i++) {
            char c = lower.charAt(i);
            if (APOSTROPHES.indexOf(c) >= 0) {
                out.append('\'');
                continue;
            }
            if (Character.UnicodeScript.of(c) == Character.UnicodeScript.CYRILLIC) {
                cyrillic = true;
            } else if (c >= 'a' && c <= 'z') {
                latin = true;
            }
            out.append(c);
        }
        if (cyrillic && latin) {
            // змішане письмо: латинські двійники кириличних літер → кирилиця
            for (int i = 0; i < out.length(); i++) {
                int at = LATIN.indexOf(out.charAt(i));
                if (at >= 0) {
                    out.setCharAt(i, CYRILLIC.charAt(at));
                }
            }
        }
        return out.toString();
    }
}
