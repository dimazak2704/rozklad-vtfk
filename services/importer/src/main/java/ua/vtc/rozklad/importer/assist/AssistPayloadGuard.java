package ua.vtc.rozklad.importer.assist;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.text.Normalizer;
import java.util.Collection;
import java.util.EnumSet;
import java.util.HexFormat;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;
import tools.jackson.databind.JsonNode;

/**
 * The importer's own check of core's masked payload before any provider call (ROADMAP §5.7): the importer must never
 * pass personal data to the model even if core's masking missed something. The payload is rejected when its
 * {@code input} (keys, strings and numbers; the {@code guard} block itself is not scanned) contains
 * <ul>
 *   <li>a word whose salted hash is in the request's deny-list ({@link #ROSTER_NAME}: a roster name, in any case form
 *       core listed, without the importer learning the names);</li>
 *   <li>an e-mail, a phone number, a run of six or more digits;</li>
 *   <li>a Cyrillic «Прізвище Ім'я По батькові» triple, a surname with initials or a pair of initials.</li>
 * </ul>
 * Placeholders from the request's allowlist ({@code [S1]}, {@code [PERSON]}, …) are removed before the scan; only
 * bracketed upper-case tokens may be allowlisted, so an allowlist cannot whitelist a name.
 *
 * <p>Hash of a word (the same as core's {@code RosterHashes}): lower-case hex of the first 16 bytes of
 * {@code SHA-256(UTF-8(salt + ":" + normal form))}; normal form: NFC, Ukrainian lower case, every apostrophe
 * look-alike as {@code '}, Latin look-alike letters as Cyrillic in a word that mixes scripts, apostrophes trimmed at
 * the ends; words are runs of letters and apostrophes (a hyphen splits), shorter than two letters are skipped.
 *
 * <p>The result names categories only, never the matched text.
 */
public final class AssistPayloadGuard {

    /** Why a payload was rejected. */
    public enum Reason {
        ROSTER_NAME, EMAIL, PHONE, DIGITS, NAME_TRIPLE, INITIALS
    }

    /** A placeholder core may allowlist: {@code [S1]}, {@code [RECORD_BOOK]}. */
    static final Pattern PLACEHOLDER = Pattern.compile("\\[[A-Z][A-Z0-9_]{0,31}]");

    private static final int HASH_BYTES = 16;
    private static final Locale UKRAINIAN = Locale.forLanguageTag("uk");
    private static final String APOSTROPHES = "'’ʼ`‘′ʹ";
    private static final String LATIN = "aceiopxykmthbj";
    private static final String CYRILLIC = "асеіорхукмтнвј";

    static final Pattern EMAIL = Pattern.compile(
            "[\\p{L}\\p{N}._%+\\-]+@[\\p{L}\\p{N}\\-]+(?:\\.[\\p{L}\\p{N}\\-]+)+");
    /** Ukrainian numbers with or without +38 and any international number with a plus and nine or more digits. */
    static final Pattern PHONE = Pattern.compile(
            "(?<![\\d+])(?:(?:\\+\\s?)?3\\s?8[\\s\\-]?)?\\(?0\\d{2}\\)?[\\s\\-]?\\d{3}[\\s\\-]?\\d{2}[\\s\\-]?\\d{2}(?!\\d)"
                    + "|(?<![\\d+])\\+\\d(?:[\\s\\-()]?\\d){8,14}(?!\\d)");
    static final Pattern DIGITS = Pattern.compile("\\d{6,}");

    private static final String UPPER = "[\\p{IsCyrillic}&&\\p{Lu}]";
    /** A lower-case Cyrillic letter or an apostrophe (the intersection is nested, so the apostrophes stay in). */
    private static final String LOWER = "[[\\p{IsCyrillic}&&\\p{Ll}]'’ʼ]";
    private static final String CAP_WORD = UPPER + LOWER + "+(?:-" + UPPER + LOWER + "+)?";
    private static final String INITIAL = UPPER + "\\.";
    private static final String PATRONYMIC = UPPER + LOWER + "*(?:ович|евич|йович|ьович|івна|ївна|ічна|інічна)";
    private static final String NOT_AFTER_LETTER = "(?<![\\p{L}'’ʼ])";
    private static final String NOT_BEFORE_LETTER = "(?![\\p{L}'’ʼ])";
    static final Pattern NAME_TRIPLE = Pattern.compile(
            NOT_AFTER_LETTER + CAP_WORD + "\\s+" + UPPER + LOWER + "+\\s+" + PATRONYMIC + NOT_BEFORE_LETTER);
    static final Pattern SURNAME_INITIALS = Pattern.compile(
            NOT_AFTER_LETTER + "(?:" + CAP_WORD + "\\s+" + INITIAL + "\\s?" + INITIAL
                    + "|" + INITIAL + "\\s?" + INITIAL + "\\s?" + CAP_WORD + NOT_BEFORE_LETTER + ")");
    static final Pattern INITIALS_PAIR = Pattern.compile(NOT_AFTER_LETTER + INITIAL + "\\s?" + INITIAL);

    private final String salt;
    private final Set<String> hashes;
    private final List<String> placeholders;
    private final MessageDigest sha256;

    /**
     * @param salt      the request's salt (any text, used as is)
     * @param hashes    lower-case hex hashes of roster word forms
     * @param allowlist placeholders to ignore; entries that are not bracketed upper-case tokens are dropped
     */
    public AssistPayloadGuard(String salt, Collection<String> hashes, Collection<String> allowlist) {
        this.salt = salt;
        this.hashes = Set.copyOf(hashes.stream().map(hash -> hash.toLowerCase(Locale.ROOT)).toList());
        this.placeholders = allowlist.stream()
                .filter(token -> token != null && PLACEHOLDER.matcher(token).matches())
                .distinct()
                .toList();
        this.sha256 = newDigest();
    }

    /** Every reason found in {@code input}; empty when the payload may go to the model. */
    public Set<Reason> check(JsonNode input) {
        Set<Reason> found = EnumSet.noneOf(Reason.class);
        scan(input, found);
        return found;
    }

    private void scan(JsonNode node, Set<Reason> found) {
        if (node == null || node.isNull() || node.isMissingNode()) {
            return;
        }
        if (node.isObject()) {
            for (Map.Entry<String, JsonNode> property : node.properties()) {
                scanText(property.getKey(), found);
                scan(property.getValue(), found);
            }
        } else if (node.isArray()) {
            for (JsonNode element : node) {
                scan(element, found);
            }
        } else if (node.isString()) {
            scanText(node.stringValue(), found);
        } else if (node.isNumber()) {
            scanText(node.decimalValue().toPlainString(), found);
        }
    }

    void scanText(String raw, Set<Reason> found) {
        if (raw == null || raw.isEmpty()) {
            return;
        }
        String text = raw;
        for (String placeholder : placeholders) {
            text = text.replace(placeholder, " ");
        }
        if (EMAIL.matcher(text).find()) {
            found.add(Reason.EMAIL);
        }
        if (PHONE.matcher(text).find()) {
            found.add(Reason.PHONE);
        }
        if (DIGITS.matcher(text).find()) {
            found.add(Reason.DIGITS);
        }
        if (NAME_TRIPLE.matcher(text).find()) {
            found.add(Reason.NAME_TRIPLE);
        }
        if (SURNAME_INITIALS.matcher(text).find() || INITIALS_PAIR.matcher(text).find()) {
            found.add(Reason.INITIALS);
        }
        if (!hashes.isEmpty() && !found.contains(Reason.ROSTER_NAME) && containsRosterWord(text)) {
            found.add(Reason.ROSTER_NAME);
        }
    }

    private boolean containsRosterWord(String text) {
        int start = -1;
        for (int i = 0; i <= text.length(); i++) {
            boolean nameChar = i < text.length() && isNameChar(text.charAt(i));
            if (nameChar && start < 0) {
                start = i;
            } else if (!nameChar && start >= 0) {
                String word = trimApostrophes(normalize(text.substring(start, i)));
                start = -1;
                if (word.codePointCount(0, word.length()) >= 2 && hashes.contains(hash(word))) {
                    return true;
                }
            }
        }
        return false;
    }

    String hash(String normalizedWord) {
        sha256.reset();
        byte[] digest = sha256.digest((salt + ":" + normalizedWord).getBytes(StandardCharsets.UTF_8));
        return HexFormat.of().formatHex(digest, 0, HASH_BYTES);
    }

    private static boolean isNameChar(char c) {
        return Character.isLetter(c) || APOSTROPHES.indexOf(c) >= 0;
    }

    /** The normal form of one word, the same as core's {@code NameText.normalize}. */
    static String normalize(String word) {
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

    private static String trimApostrophes(String word) {
        int from = 0;
        int to = word.length();
        while (from < to && word.charAt(from) == '\'') {
            from++;
        }
        while (to > from && word.charAt(to - 1) == '\'') {
            to--;
        }
        return word.substring(from, to);
    }

    private static MessageDigest newDigest() {
        try {
            return MessageDigest.getInstance("SHA-256");
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException("SHA-256 is part of every JDK", e);
        }
    }
}
