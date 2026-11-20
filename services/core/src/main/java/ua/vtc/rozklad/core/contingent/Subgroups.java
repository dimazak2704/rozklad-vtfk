package ua.vtc.rozklad.core.contingent;

import java.time.LocalDate;
import java.util.Collection;
import java.util.OptionalInt;
import java.util.UUID;

/**
 * Resolves a student's subgroup from the assignments of one semester (the journal loads them once with
 * {@link ContingentQueries#subgroupAssignments} and resolves every cell in memory): an assignment for the
 * discipline wins over the default one ({@code disciplineId} {@code null}).
 */
public final class Subgroups {

    private Subgroups() {
    }

    /** Subgroup number on {@code date}, empty when the student has no assignment covering it. */
    public static OptionalInt resolve(Collection<SubgroupSpan> assignments, UUID studentId, UUID disciplineId,
                                      LocalDate date) {
        OptionalInt fallback = OptionalInt.empty();
        for (SubgroupSpan span : assignments) {
            if (!span.studentId().equals(studentId) || !span.covers(date)) {
                continue;
            }
            if (span.disciplineId() == null) {
                fallback = OptionalInt.of(span.subgroupNumber());
            } else if (span.disciplineId().equals(disciplineId)) {
                return OptionalInt.of(span.subgroupNumber());
            }
        }
        return fallback;
    }
}
