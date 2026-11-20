package ua.vtc.rozklad.officedocs;

import java.util.Objects;

/** Text checks shared by the model: XML-safe characters and the Excel cell limit. */
final class Texts {

    /** Excel refuses longer cell texts; DOCX has no limit, but one model serves both formats. */
    static final int MAX_LENGTH = 32_767;

    private Texts() {
    }

    /**
     * Normalises line ends to {@code \n} and drops characters XML 1.0 cannot carry (control characters other
     * than tab and line feed, lone surrogates, U+FFFE/U+FFFF): POI would otherwise write a file Word and Excel
     * refuse to open.
     */
    static String clean(String text) {
        if (text == null) {
            return null;
        }
        String normalised = text.replace("\r\n", "\n").replace('\r', '\n');
        StringBuilder out = new StringBuilder(normalised.length());
        for (int i = 0; i < normalised.length(); i++) {
            char c = normalised.charAt(i);
            if (Character.isHighSurrogate(c) && i + 1 < normalised.length()
                    && Character.isLowSurrogate(normalised.charAt(i + 1))) {
                out.append(c).append(normalised.charAt(++i));
            } else if (allowed(c)) {
                out.append(c);
            }
        }
        if (out.length() > MAX_LENGTH) {
            throw new IllegalArgumentException("A text is longer than " + MAX_LENGTH + " characters");
        }
        return out.toString();
    }

    /** {@link #clean(String)} of a required, non-blank text, stripped. */
    static String required(String text, String what) {
        Objects.requireNonNull(text, what);
        String cleaned = clean(text).strip();
        if (cleaned.isEmpty()) {
            throw new IllegalArgumentException(what + " must not be blank");
        }
        return cleaned;
    }

    /** {@link #clean(String)} of an optional text, stripped: {@code null} becomes empty. */
    static String optional(String text) {
        return text == null ? "" : clean(text).strip();
    }

    private static boolean allowed(char c) {
        if (c == '\t' || c == '\n') {
            return true;
        }
        if (c < 0x20 || c == 0xFFFE || c == 0xFFFF) {
            return false;
        }
        return !Character.isSurrogate(c);
    }
}
