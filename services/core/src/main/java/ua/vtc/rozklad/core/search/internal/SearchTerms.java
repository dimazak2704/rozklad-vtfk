package ua.vtc.rozklad.core.search.internal;

import java.util.Arrays;
import java.util.List;
import java.util.Optional;
import ua.vtc.rozklad.core.catalog.CatalogText;
import ua.vtc.rozklad.core.catalog.GroupCodes;
import ua.vtc.rozklad.core.search.SearchQueries;

/**
 * A search query turned into LIKE patterns. The query is normalized like the catalog search ({@link CatalogText}:
 * lowercase, apostrophes dropped) and cut to its first two words; a hit must match both words (a one-word query
 * repeats the word). Three readings are tried and any of them may match:
 * <ul>
 *   <li>{@code typed}: the text as typed;</li>
 *   <li>{@code layout}: the text typed in the English keyboard layout while meaning Ukrainian («rj» → «ко»); the
 *   same as {@code typed} when the query has no Latin letters;</li>
 *   <li>{@code code}: the first word read as a group code with Latin look-alikes («4ki1» → «4кі1»), for gradebooks
 *   only; the same as {@code typed} when the word does not look like a group code.</li>
 * </ul>
 * Patterns escape {@code %}, {@code _} and {@code \} so a typed wildcard matches only itself.
 */
record SearchTerms(Reading typed, Reading layout, Reading code) {

    /** The two words of one reading with their prefix ({@code "ко%"}) and word-start ({@code "% ко%"}) patterns. */
    record Reading(String first, String second) {

        String prefix(int word) {
            return escape(word == 1 ? first : second) + "%";
        }

        String wordStart(int word) {
            return "% " + escape(word == 1 ? first : second) + "%";
        }
    }

    /** The terms of a query; empty when it is shorter than {@link SearchQueries#MIN_QUERY_LENGTH} or has no words. */
    static Optional<SearchTerms> parse(String query) {
        if (query == null) {
            return Optional.empty();
        }
        String stripped = query.strip();
        if (stripped.codePointCount(0, stripped.length()) < SearchQueries.MIN_QUERY_LENGTH) {
            return Optional.empty();
        }
        Optional<Reading> typed = reading(CatalogText.normalize(stripped));
        if (typed.isEmpty()) {
            return Optional.empty();
        }
        Reading layout = hasLatinLetters(stripped)
                ? reading(CatalogText.normalize(CatalogText.fromEnglishLayout(stripped))).orElse(typed.get())
                : typed.get();
        String firstWord = stripped.split("\\s+", 2)[0];
        Reading code = GroupCodes.variants(firstWord).stream().findFirst()
                .map(variant -> new Reading(CatalogText.normalize(variant),
                        typed.get().second().equals(typed.get().first())
                                ? CatalogText.normalize(variant) : typed.get().second()))
                .orElse(typed.get());
        return Optional.of(new SearchTerms(typed.get(), layout, code));
    }

    private static Optional<Reading> reading(String normalized) {
        List<String> words = Arrays.stream(normalized.split(" ")).filter(word -> !word.isEmpty()).limit(2).toList();
        if (words.isEmpty()) {
            return Optional.empty();
        }
        return Optional.of(new Reading(words.getFirst(), words.size() > 1 ? words.get(1) : words.getFirst()));
    }

    private static boolean hasLatinLetters(String text) {
        return text.chars().anyMatch(ch -> (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z'));
    }

    static String escape(String word) {
        return word.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_");
    }
}
