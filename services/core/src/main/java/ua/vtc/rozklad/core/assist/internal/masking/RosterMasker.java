package ua.vtc.rozklad.core.assist.internal.masking;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.util.ArrayList;
import java.util.Collection;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Collectors;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.JsonNodeFactory;
import tools.jackson.databind.node.ObjectNode;
import ua.vtc.rozklad.core.assist.RosterEntry;

/**
 * Removes personal data from text and JSON before it leaves core for an LLM (ROADMAP §5.7). Built per request from
 * the roster of the caller's scope:
 * <ol>
 *   <li>contacts first: e-mails → {@value #EMAIL}, phones → {@value #PHONE}, the roster's record book numbers →
 *       {@value #RECORD_BOOK}, any run of six or more digits → {@value #NUMBER};</li>
 *   <li>roster names: surnames, first names, patronymics and short forms of first names in any case
 *       ({@link NameForms}), double surnames, initials next to a name, Latin look-alike letters and the official
 *       transliteration. A run of name words and initials that points to exactly one student becomes that student's
 *       pseudonym ({@link PseudonymMap}, {@code [S1]}); a run that fits several students becomes {@value #NAME};</li>
 *   <li>people outside the roster (teachers, students of other groups): a «Прізвище Ім'я По батькові» triple and a
 *       surname with two initials → {@value #PERSON}; two initials alone → {@value #INITIALS}.</li>
 * </ol>
 * Over-masking is accepted (a student named Роман hides the word «роман»): the rule is that nothing personal leaves.
 */
public final class RosterMasker {

    public static final String EMAIL = "[EMAIL]";
    public static final String PHONE = "[PHONE]";
    public static final String NUMBER = "[NUMBER]";
    public static final String RECORD_BOOK = "[RECORD_BOOK]";
    public static final String NAME = "[NAME]";
    public static final String PERSON = "[PERSON]";
    public static final String INITIALS = "[INITIALS]";

    /** Fixed placeholders (pseudonyms come on top): the importer guard allows them. */
    public static final List<String> PLACEHOLDERS = List.of(EMAIL, PHONE, NUMBER, RECORD_BOOK, NAME, PERSON, INITIALS);

    static final Pattern EMAIL_PATTERN = Pattern.compile(
            "[\\p{L}\\p{N}._%+\\-]+@[\\p{L}\\p{N}\\-]+(?:\\.[\\p{L}\\p{N}\\-]+)+");
    /** Ukrainian numbers with or without +38 and any international number with a plus and nine or more digits. */
    static final Pattern PHONE_PATTERN = Pattern.compile(
            "(?<![\\d+])(?:(?:\\+\\s?)?3\\s?8[\\s\\-]?)?\\(?0\\d{2}\\)?[\\s\\-]?\\d{3}[\\s\\-]?\\d{2}[\\s\\-]?\\d{2}(?!\\d)"
                    + "|(?<![\\d+])\\+\\d(?:[\\s\\-()]?\\d){8,14}(?!\\d)");
    static final Pattern DIGITS_PATTERN = Pattern.compile("\\d{6,}");

    private static final String UPPER = "[\\p{IsCyrillic}&&\\p{Lu}]";
    // the inner class keeps the apostrophes out of the intersection: [a&&b'] would intersect with the apostrophes too
    private static final String LOWER = "[[\\p{IsCyrillic}&&\\p{Ll}]'’ʼ]";
    private static final String CAP_WORD = UPPER + LOWER + "+(?:-" + UPPER + LOWER + "+)?";
    private static final String INITIAL = UPPER + "\\.";
    private static final String PATRONYMIC = UPPER + LOWER + "*(?:ович|евич|йович|ьович|івна|ївна|ічна|інічна)";
    private static final String NOT_AFTER_LETTER = "(?<![\\p{L}'’ʼ])";
    private static final String NOT_BEFORE_LETTER = "(?![\\p{L}'’ʼ])";
    static final Pattern PERSON_TRIPLE = Pattern.compile(
            NOT_AFTER_LETTER + CAP_WORD + "\\s+" + UPPER + LOWER + "+\\s+" + PATRONYMIC + NOT_BEFORE_LETTER);
    static final Pattern SURNAME_INITIALS = Pattern.compile(
            NOT_AFTER_LETTER + "(?:" + CAP_WORD + "\\s+" + INITIAL + "\\s?" + INITIAL
                    + "|" + INITIAL + "\\s?" + INITIAL + "\\s?" + CAP_WORD + NOT_BEFORE_LETTER + ")");
    static final Pattern INITIALS_PAIR = Pattern.compile(NOT_AFTER_LETTER + INITIAL + "\\s?" + INITIAL);

    /** Rounded so a decimal number never carries a digit run of six. */
    private static final int DECIMALS = 3;

    private final List<RosterEntry> roster;
    private final Map<String, Set<Integer>> exact = new HashMap<>();
    private final Map<String, Set<Integer>> stems = new HashMap<>();
    private final Pattern recordBooks;

    public RosterMasker(Collection<RosterEntry> roster, Diminutives diminutives) {
        this.roster = List.copyOf(roster);
        Set<String> books = new LinkedHashSet<>();
        for (int i = 0; i < this.roster.size(); i++) {
            RosterEntry student = this.roster.get(i);
            index(i, student.lastName(), null);
            index(i, student.firstName(), diminutives);
            index(i, student.middleName(), null);
            if (student.recordBookNo() != null && !student.recordBookNo().isBlank()) {
                books.add(student.recordBookNo().strip());
            }
        }
        this.recordBooks = books.isEmpty() ? null : Pattern.compile("(?<![\\p{L}\\p{N}])(?:"
                + books.stream().sorted((a, b) -> b.length() - a.length()).map(Pattern::quote)
                .collect(Collectors.joining("|")) + ")(?![\\p{L}\\p{N}])",
                Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CASE);
    }

    /** Every exact name form and record book of the roster in normal form: the source of the hashed deny-list. */
    public Set<String> denyList() {
        Set<String> all = new TreeSet<>(exact.keySet());
        for (RosterEntry student : roster) {
            if (student.recordBookNo() != null && !student.recordBookNo().isBlank()) {
                all.add(NameText.normalize(student.recordBookNo().strip()));
            }
        }
        return all;
    }

    public int rosterSize() {
        return roster.size();
    }

    /** Masked copy of the text; pseudonyms are added to {@code pseudonyms}. */
    public String mask(String text, PseudonymMap pseudonyms) {
        if (text == null || text.isEmpty()) {
            return text;
        }
        String out = EMAIL_PATTERN.matcher(text).replaceAll(EMAIL);
        out = PHONE_PATTERN.matcher(out).replaceAll(PHONE);
        if (recordBooks != null) {
            out = recordBooks.matcher(out).replaceAll(RECORD_BOOK);
        }
        out = DIGITS_PATTERN.matcher(out).replaceAll(NUMBER);
        out = maskNames(out, pseudonyms);
        out = PERSON_TRIPLE.matcher(out).replaceAll(PERSON);
        out = SURNAME_INITIALS.matcher(out).replaceAll(PERSON);
        return INITIALS_PAIR.matcher(out).replaceAll(INITIALS);
    }

    /**
     * Masked deep copy of a JSON tree: text values and property names are masked, an integer of six or more digits
     * becomes {@value #NUMBER}, a decimal is rounded to {@value #DECIMALS} places.
     */
    public JsonNode mask(JsonNode node, PseudonymMap pseudonyms) {
        if (node == null || node.isNull() || node.isMissingNode() || node.isBoolean()) {
            return node;
        }
        JsonNodeFactory nodes = JsonNodeFactory.instance;
        if (node.isString()) {
            return nodes.stringNode(mask(node.stringValue(), pseudonyms));
        }
        if (node.isIntegralNumber()) {
            return DIGITS_PATTERN.matcher(node.bigIntegerValue().abs().toString()).find()
                    ? nodes.stringNode(NUMBER) : node;
        }
        if (node.isNumber()) {
            BigDecimal rounded = node.decimalValue().setScale(DECIMALS, RoundingMode.HALF_UP).stripTrailingZeros();
            return DIGITS_PATTERN.matcher(rounded.toPlainString()).find()
                    ? nodes.stringNode(NUMBER) : nodes.numberNode(rounded);
        }
        if (node.isArray()) {
            ArrayNode copy = nodes.arrayNode(node.size());
            for (JsonNode item : node) {
                copy.add(mask(item, pseudonyms));
            }
            return copy;
        }
        if (node.isObject()) {
            ObjectNode copy = nodes.objectNode();
            for (Map.Entry<String, JsonNode> property : node.properties()) {
                String key = mask(property.getKey(), pseudonyms);
                String unique = key;
                for (int n = 2; copy.has(unique); n++) {
                    unique = key + "#" + n;
                }
                copy.set(unique, mask(property.getValue(), pseudonyms));
            }
            return copy;
        }
        // бінарні та інші вузли в запити до ШІ не потрапляють
        return nodes.stringNode("[DATA]");
    }

    /**
     * What a masked text still carries (kinds only, never the value): the last check before a request leaves core.
     * Empty for a clean text.
     */
    public Set<String> leaks(String maskedText) {
        Set<String> found = new TreeSet<>();
        if (maskedText == null || maskedText.isEmpty()) {
            return found;
        }
        if (EMAIL_PATTERN.matcher(maskedText).find()) {
            found.add("EMAIL");
        }
        if (PHONE_PATTERN.matcher(maskedText).find()) {
            found.add("PHONE");
        }
        if (DIGITS_PATTERN.matcher(maskedText).find()) {
            found.add("DIGITS");
        }
        if (recordBooks != null && recordBooks.matcher(maskedText).find()) {
            found.add("RECORD_BOOK");
        }
        if (PERSON_TRIPLE.matcher(maskedText).find() || SURNAME_INITIALS.matcher(maskedText).find()
                || INITIALS_PAIR.matcher(maskedText).find()) {
            found.add("PERSON");
        }
        for (Word word : words(maskedText)) {
            if (exact.containsKey(word.normalized)) {
                found.add("ROSTER_NAME");
                break;
            }
        }
        return found;
    }

    // --- roster names ---------------------------------------------------------------------------------------

    private void index(int student, String name, Diminutives diminutives) {
        if (name == null) {
            return;
        }
        for (String part : name.strip().split("[\\s\\-]+")) {
            String normalized = NameText.normalize(part);
            normalized = trimApostrophes(normalized);
            if (normalized.length() < 2) {
                continue;
            }
            indexWord(student, normalized);
            String latin = Transliteration.of(normalized);
            if (latin.length() >= 3 && !latin.equals(normalized)) {
                put(exact, latin, student);
            }
            if (diminutives != null) {
                for (String shortForm : diminutives.of(normalized)) {
                    indexWord(student, shortForm);
                }
            }
        }
    }

    private void indexWord(int student, String normalized) {
        NameForms forms = NameForms.of(normalized);
        forms.forms().forEach(form -> put(exact, form, student));
        forms.stems().forEach(stem -> put(stems, stem, student));
    }

    private static void put(Map<String, Set<Integer>> index, String key, int student) {
        index.computeIfAbsent(key, k -> new HashSet<>()).add(student);
    }

    /** Students whose name a word (normal form) can be: an exact form first, otherwise stem + a short ending. */
    Set<Integer> candidates(String normalized) {
        Set<Integer> hit = exact.get(normalized);
        if (hit != null) {
            return hit;
        }
        Set<Integer> found = null;
        for (int cut = 0; cut <= 3; cut++) {
            int stemLength = normalized.length() - cut;
            if (stemLength < NameForms.MIN_STEM) {
                break;
            }
            if (!NameForms.ENDINGS.contains(normalized.substring(stemLength))) {
                continue;
            }
            Set<Integer> byStem = stems.get(normalized.substring(0, stemLength));
            if (byStem != null) {
                if (found == null) {
                    found = new HashSet<>();
                }
                found.addAll(byStem);
            }
        }
        return found == null ? Set.of() : found;
    }

    private String maskNames(String text, PseudonymMap pseudonyms) {
        if (roster.isEmpty()) {
            return text;
        }
        List<Word> words = words(text);
        List<Replacement> replacements = new ArrayList<>();
        Segment current = null;
        Word previous = null;
        for (Word word : words) {
            boolean initial = isInitial(text, word);
            Set<Integer> candidates = initial ? Set.of() : candidates(word.normalized);
            boolean name = !candidates.isEmpty();
            boolean joined = previous != null && current != null && gapJoins(text, previous, word);
            if (!name && !initial) {
                close(current, text, pseudonyms, replacements);
                current = null;
                previous = word;
                continue;
            }
            if (current == null || !joined) {
                close(current, text, pseudonyms, replacements);
                current = new Segment();
            }
            if (initial) {
                current.add(word, true, null);
            } else if (current.candidates == null) {
                current.add(word, false, candidates);
            } else {
                Set<Integer> both = new HashSet<>(current.candidates);
                both.retainAll(candidates);
                if (both.isEmpty()) {
                    // інший студент поруч: «Коваленко О. П. Сидоренко» — ініціали лишаються першому
                    close(current, text, pseudonyms, replacements);
                    current = new Segment();
                    current.add(word, false, candidates);
                } else {
                    current.candidates = both;
                    current.add(word, false, null);
                }
            }
            previous = word;
        }
        close(current, text, pseudonyms, replacements);
        if (replacements.isEmpty()) {
            return text;
        }
        StringBuilder out = new StringBuilder(text.length());
        int at = 0;
        for (Replacement replacement : replacements) {
            out.append(text, at, replacement.start).append(replacement.token);
            at = replacement.end;
        }
        return out.append(text, at, text.length()).toString();
    }

    private void close(Segment segment, String text, PseudonymMap pseudonyms, List<Replacement> replacements) {
        if (segment == null || segment.candidates == null) {
            return;
        }
        Set<Integer> candidates = segment.candidates;
        if (!segment.initials.isEmpty() && candidates.size() > 1) {
            Set<Integer> fitting = candidates.stream()
                    .filter(index -> initialsFit(roster.get(index), segment.initials))
                    .collect(Collectors.toSet());
            if (!fitting.isEmpty()) {
                candidates = fitting;
            }
        }
        String token = candidates.size() == 1
                ? pseudonyms.tokenFor(roster.get(candidates.iterator().next())) : NAME;
        Word first = segment.words.getFirst();
        Word last = segment.words.getLast();
        int end = last.end;
        if (segment.lastIsInitial && end < text.length() && text.charAt(end) == '.') {
            end++;
        }
        replacements.add(new Replacement(first.start, end, token));
    }

    private static boolean initialsFit(RosterEntry student, List<Character> initials) {
        Set<Character> letters = new HashSet<>();
        for (String part : new String[] {student.lastName(), student.firstName(), student.middleName()}) {
            if (part != null && !part.isBlank()) {
                letters.add(NameText.normalize(part.strip()).charAt(0));
            }
        }
        return letters.containsAll(initials);
    }

    /** Between two words of one name only spaces, dots of initials and the hyphen of a double surname. */
    private static boolean gapJoins(String text, Word left, Word right) {
        if (right.start - left.end > 4) {
            return false;
        }
        for (int i = left.end; i < right.start; i++) {
            char c = text.charAt(i);
            if (c != ' ' && c != '\t' && c != ' ' && c != '.' && c != '-') {
                return false;
            }
        }
        return true;
    }

    private static boolean isInitial(String text, Word word) {
        return word.end - word.start == 1 && Character.isUpperCase(text.charAt(word.start))
                && word.end < text.length() && text.charAt(word.end) == '.';
    }

    /** Words: letters and apostrophes inside a word (a hyphen splits; a quote around a word is not part of it). */
    static List<Word> words(String text) {
        List<Word> words = new ArrayList<>();
        int i = 0;
        int length = text.length();
        while (i < length) {
            if (!Character.isLetter(text.charAt(i))) {
                i++;
                continue;
            }
            int start = i;
            while (i < length && NameText.isNameChar(text.charAt(i))) {
                i++;
            }
            int end = i;
            while (end > start && NameText.isApostrophe(text.charAt(end - 1))) {
                end--;
            }
            words.add(new Word(start, end, NameText.normalize(text.substring(start, end))));
        }
        return words;
    }

    private static String trimApostrophes(String word) {
        int start = 0;
        int end = word.length();
        while (start < end && word.charAt(start) == '\'') {
            start++;
        }
        while (end > start && word.charAt(end - 1) == '\'') {
            end--;
        }
        return word.substring(start, end);
    }

    record Word(int start, int end, String normalized) {
    }

    private record Replacement(int start, int end, String token) {
    }

    /** Consecutive name words and initials that may be one person. */
    private static final class Segment {
        private final List<Word> words = new ArrayList<>();
        private final List<Character> initials = new ArrayList<>();
        private Set<Integer> candidates;
        private boolean lastIsInitial;

        void add(Word word, boolean initial, Set<Integer> firstCandidates) {
            words.add(word);
            lastIsInitial = initial;
            if (initial) {
                initials.add(word.normalized.charAt(0));
            } else if (firstCandidates != null) {
                candidates = firstCandidates;
            }
        }
    }
}
