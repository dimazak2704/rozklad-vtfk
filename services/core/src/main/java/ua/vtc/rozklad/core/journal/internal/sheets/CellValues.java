package ua.vtc.rozklad.core.journal.internal.sheets;

import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;
import ua.vtc.rozklad.core.journal.GradeScale;

/**
 * Reads one cell of a Sheets journal: a grade on the gradebook's scale («5», «11»), a mark from the caller's
 * dictionary («н», «Н», «нб», «н/б» are the absence mark «н»; «зар.» is «зар» when the dictionary has it), or
 * nothing. Anything else is invalid and is not carried over.
 */
final class CellValues {

    /** Spellings of the absence mark teachers use in Sheets. */
    static final Map<String, String> ALIASES = Map.of("нб", "н", "н/б", "н", "нв", "н", "н/я", "н", "абс", "н");
    /**
     * Mark-like tokens that may be shown to the AI as samples (never a free word: a short first name must not get
     * there). Digits up to three are always allowed.
     */
    static final Set<String> SAMPLE_MARKS = Set.of("н", "нб", "н/б", "в", "на", "зар", "незар", "нз", "зв", "хв",
            "н/а", "зар.");

    private static final Pattern NUMBER = Pattern.compile("^\\d{1,3}$");

    /** What the cell holds. */
    enum Kind {
        EMPTY, GRADE, MARK, INVALID
    }

    /** {@code grade} for GRADE, {@code markCode} (the dictionary's key) for MARK. */
    record Value(Kind kind, Integer grade, String markCode) {

        static final Value EMPTY = new Value(Kind.EMPTY, null, null);
        static final Value INVALID = new Value(Kind.INVALID, null, null);
    }

    private CellValues() {
    }

    /**
     * @param marks the caller's active mark codes as {@code strip().toLowerCase()} keys
     */
    static Value read(String raw, GradeScale scale, Set<String> marks) {
        if (raw == null || raw.isBlank()) {
            return Value.EMPTY;
        }
        String text = raw.strip();
        if (NUMBER.matcher(text).matches()) {
            int grade = Integer.parseInt(text);
            return scale.contains(grade) ? new Value(Kind.GRADE, grade, null) : Value.INVALID;
        }
        String key = text.toLowerCase(Locale.ROOT);
        if (marks.contains(key)) {
            return new Value(Kind.MARK, null, key);
        }
        String trimmed = key.endsWith(".") ? key.substring(0, key.length() - 1) : key;
        String alias = ALIASES.getOrDefault(trimmed, trimmed);
        if (marks.contains(alias)) {
            return new Value(Kind.MARK, null, alias);
        }
        return Value.INVALID;
    }

    /** A value the AI may see as a sample of a column: a number up to three digits or a known mark spelling. */
    static boolean sample(String raw) {
        if (raw == null || raw.isBlank()) {
            return false;
        }
        String text = raw.strip().toLowerCase(Locale.ROOT);
        return NUMBER.matcher(text).matches() || SAMPLE_MARKS.contains(text);
    }
}
