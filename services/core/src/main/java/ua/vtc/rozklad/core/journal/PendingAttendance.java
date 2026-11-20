package ua.vtc.rozklad.core.journal;

import java.time.LocalDate;
import java.util.Objects;
import java.util.UUID;

/**
 * An ACTIVE LESSON column of the date without any cell yet: nobody has marked the pair. Whether the pair has
 * started is the caller's question (it knows the bell times and the time it asks at).
 *
 * @param teacherId      who teaches the pair (the scheduled teacher or the substitute), {@code null} if unknown
 * @param subgroupNumber 0 = the whole group
 * @param fromChange     the pair was made by a change of the schedule (a substitution, an extra pair)
 */
public record PendingAttendance(UUID columnId, UUID gradebookId, UUID groupId, UUID disciplineId, UUID teacherId,
                                LocalDate date, int pair, int subgroupNumber, boolean fromChange) {

    public PendingAttendance {
        Objects.requireNonNull(columnId, "columnId");
        Objects.requireNonNull(gradebookId, "gradebookId");
        Objects.requireNonNull(groupId, "groupId");
        Objects.requireNonNull(disciplineId, "disciplineId");
        Objects.requireNonNull(date, "date");
    }
}
