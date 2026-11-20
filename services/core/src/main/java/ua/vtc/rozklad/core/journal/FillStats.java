package ua.vtc.rozklad.core.journal;

import java.util.Objects;
import java.util.UUID;

/**
 * How full one gradebook is over a date range: its ACTIVE LESSON columns in the range ({@code pairs}) and how many of
 * them hold at least one cell ({@code filledPairs}); {@code entries} counts the cells of those columns. A gradebook
 * without pairs in the range is not listed.
 */
public record FillStats(UUID gradebookId, UUID groupId, UUID disciplineId, int pairs, int filledPairs, int entries) {

    public FillStats {
        Objects.requireNonNull(gradebookId, "gradebookId");
        Objects.requireNonNull(groupId, "groupId");
        Objects.requireNonNull(disciplineId, "disciplineId");
    }

    /** {@code filledPairs / pairs} in 0..1. */
    public double fillRate() {
        return pairs == 0 ? 0 : (double) filledPairs / pairs;
    }
}
