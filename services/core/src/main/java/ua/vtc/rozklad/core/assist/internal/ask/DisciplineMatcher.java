package ua.vtc.rozklad.core.assist.internal.ask;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collection;
import java.util.List;
import java.util.Set;
import java.util.stream.Collectors;
import ua.vtc.rozklad.core.catalog.DisciplineRef;

/**
 * Finds the discipline a question names among the ones the caller reads in the group: by its short name («БД»,
 * «СТП»), by the initials of its name («Бази даних» → «бд») or by the stems of its long words in any case («з бази
 * даних», «з англійської»). The best score wins; equal best scores are an ambiguity the user resolves. Pure.
 */
final class DisciplineMatcher {

    private static final int SHORT_NAME = 100;
    private static final int ACRONYM = 90;
    private static final int STEM = 10;
    /** Words of a name that say nothing about which discipline it is. */
    private static final Set<String> GENERIC = Set.of("основи", "мова", "мови", "та", "і", "й", "з", "в", "у",
            "для", "професійного", "спрямування", "практика", "курс");

    private DisciplineMatcher() {
    }

    /**
     * @param match     the single best discipline, or {@code null}
     * @param ambiguous the disciplines that tie for the best score (two or more), otherwise empty
     */
    record Result(DisciplineRef match, List<DisciplineRef> ambiguous) {

        Result {
            ambiguous = List.copyOf(ambiguous);
        }

        static Result none() {
            return new Result(null, List.of());
        }
    }

    static Result match(String residual, Collection<DisciplineRef> candidates) {
        if (residual == null || residual.isBlank() || candidates.isEmpty()) {
            return Result.none();
        }
        List<String> words = words(residual);
        Set<String> compactWords = words.stream().collect(Collectors.toSet());
        int best = 0;
        List<DisciplineRef> top = new ArrayList<>();
        for (DisciplineRef discipline : candidates) {
            int score = score(discipline, words, compactWords);
            if (score == 0 || score < best) {
                continue;
            }
            if (score > best) {
                best = score;
                top.clear();
            }
            top.add(discipline);
        }
        if (top.isEmpty()) {
            return Result.none();
        }
        return top.size() == 1 ? new Result(top.getFirst(), List.of()) : new Result(null, top);
    }

    private static int score(DisciplineRef discipline, List<String> words, Set<String> compactWords) {
        String shortName = compact(discipline.shortName());
        if (shortName.length() >= 2 && compactWords.contains(shortName)) {
            return SHORT_NAME;
        }
        List<String> nameWords = words(discipline.name());
        List<String> significant = nameWords.stream().filter(word -> !GENERIC.contains(word)).toList();
        if (nameWords.size() >= 2) {
            String acronym = nameWords.stream().filter(word -> word.length() > 1)
                    .map(word -> word.substring(0, 1)).collect(Collectors.joining());
            if (acronym.length() >= 2 && compactWords.contains(acronym)) {
                return ACRONYM;
            }
        }
        int matched = 0;
        for (String nameWord : significant) {
            if (nameWord.length() < 5) {
                continue;
            }
            String stem = nameWord.substring(0, Math.max(4, nameWord.length() - 3));
            if (words.stream().anyMatch(word -> word.startsWith(stem))) {
                matched++;
            }
        }
        return matched * STEM;
    }

    /** Lower-case words of letters (apostrophes kept), dots and hyphens dropped inside a word. */
    private static List<String> words(String text) {
        return Arrays.stream(RuleGrammar.normalize(text).replaceAll("[.\\-]", "").split("[^\\p{L}']+"))
                .filter(word -> !word.isBlank()).toList();
    }

    private static String compact(String text) {
        return RuleGrammar.normalize(text).replaceAll("[^\\p{L}']", "");
    }
}
