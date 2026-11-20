package ua.vtc.rozklad.core.assist;

import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Objects;

/**
 * Small-count suppression for aggregates sent to an LLM (ROADMAP §5.7, DEC-39): a count of one or two students could
 * point at a person, so it becomes {@value #SUPPRESSED}, and a category with fewer than {@value #THRESHOLD} students
 * is merged into {@value #OTHERS}. Zero stays zero (it names nobody).
 */
public final class SmallCountSuppressor {

    /** Smallest count shown as a number. */
    public static final int THRESHOLD = 3;
    /** What a count of one or two becomes. */
    public static final String SUPPRESSED = "<3";
    /** The category that collects the small ones. */
    public static final String OTHERS = "інші";

    private SmallCountSuppressor() {
    }

    /** {@code true} when the count may be shown as a number (0 or at least {@value #THRESHOLD}). */
    public static boolean reportable(long count) {
        requireNonNegative(count);
        return count == 0 || count >= THRESHOLD;
    }

    /** The count as an {@link Long} when reportable, otherwise {@value #SUPPRESSED}. */
    public static Object count(long count) {
        return reportable(count) ? (Object) count : SUPPRESSED;
    }

    /**
     * Categories with their student counts, in the given order: categories below {@value #THRESHOLD} are summed into
     * {@value #OTHERS} (last), and that sum is suppressed again when it is one or two. A category already named
     * {@value #OTHERS} joins the merged one. Zero categories are kept (they name nobody).
     *
     * @return category → {@link Long} or {@value #SUPPRESSED}
     */
    public static Map<String, Object> categories(Map<String, ? extends Number> counts) {
        Objects.requireNonNull(counts, "counts");
        Map<String, Object> out = new LinkedHashMap<>();
        long others = 0;
        boolean anyOthers = false;
        for (Map.Entry<String, ? extends Number> entry : counts.entrySet()) {
            String category = Objects.requireNonNull(entry.getKey(), "category");
            long count = Objects.requireNonNull(entry.getValue(), "count").longValue();
            requireNonNegative(count);
            if (OTHERS.equals(category) || (count > 0 && count < THRESHOLD)) {
                others += count;
                anyOthers = true;
            } else {
                out.put(category, count);
            }
        }
        if (anyOthers) {
            out.put(OTHERS, count(others));
        }
        return out;
    }

    private static void requireNonNegative(long count) {
        if (count < 0) {
            throw new IllegalArgumentException("a count cannot be negative: " + count);
        }
    }
}
