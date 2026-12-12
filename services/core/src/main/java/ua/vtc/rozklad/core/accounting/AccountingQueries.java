package ua.vtc.rozklad.core.accounting;

import java.time.LocalDate;
import java.time.YearMonth;
import java.util.Collection;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import ua.vtc.rozklad.core.timetable.LessonOrigin;

/**
 * Read API of the accounting module for other modules (substitution ranks disciplines behind plan, reports builds
 * the teacher timesheet).
 */
public interface AccountingQueries {

    /** Progress of every discipline that has load items for the group in the semester, by discipline id. */
    Map<UUID, DisciplineProgress> progressOfGroup(UUID semesterId, UUID groupId);

    /**
     * {@link #progressOfGroup} for several groups of one semester at once: the semester, the bell times
     * and the hours per pair are read once instead of once per group. Keys follow {@code groupIds}.
     */
    Map<UUID, Map<UUID, DisciplineProgress>> progressOfGroups(UUID semesterId, Collection<UUID> groupIds);

    /** Academic hours counted for one pair (setting {@code accounting.hoursPerPair}, default 2). */
    int hoursPerPair();

    /**
     * The ledger's lessons taught by one teacher in a month (any semester the month touches): every SCHEDULED dated
     * lesson with {@code teacher_id = teacherId}, ordered by date, pair and group. Each carries the hours the ledger
     * counts for it ({@link #hoursPerPair()}) and whether it has ended by the same rule as {@code fact}, so summing
     * the ended lessons of one group × discipline over a semester gives the ledger's {@code fact} when one teacher
     * teaches it to the whole group. A stream lesson is one lesson per group, as in the ledger.
     */
    List<TeacherLesson> ledgerLessons(UUID teacherId, YearMonth month);

    /**
     * One lesson of {@link #ledgerLessons}.
     *
     * @param subgroup 0 for the whole group
     * @param streamId the stream (one class for several groups), or {@code null}
     * @param origin   timetable ({@code TEMPLATE}), a change of an order ({@code CHANGE}) or an extra pair
     *                 ({@code ADDITIONAL}, {@code BLOCK})
     * @param ended    the pair is over (past day, or today after its bell): counted in {@code fact}
     * @param hours    academic hours of the pair
     */
    record TeacherLesson(UUID lessonId, UUID semesterId, LocalDate date, int pair, UUID groupId, UUID disciplineId,
                         int subgroup, UUID streamId, LessonOrigin origin, boolean ended, int hours) {

        public TeacherLesson {
            Objects.requireNonNull(lessonId, "lessonId");
            Objects.requireNonNull(semesterId, "semesterId");
            Objects.requireNonNull(date, "date");
            Objects.requireNonNull(groupId, "groupId");
            Objects.requireNonNull(disciplineId, "disciplineId");
            Objects.requireNonNull(origin, "origin");
        }
    }
}
