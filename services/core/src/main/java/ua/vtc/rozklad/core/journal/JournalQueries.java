package ua.vtc.rozklad.core.journal;

import java.time.LocalDate;
import java.util.List;
import java.util.Set;
import java.util.UUID;

/**
 * Read API of the journal for other modules (curator, cabinet, rating, reports, search, notification internals).
 * Records carry ids only, never names. Dates are inclusive. Each call reads a fixed number of statements (at most
 * three) whatever the size of the journal. Callers do their own access checks: these methods answer for any id.
 *
 * <p>Rules shared by the absence methods: an absence is a cell with an absence mark in an ACTIVE LESSON column (a
 * cancelled or vanished pair is not counted, «в» is not an absence), inside a membership span of the student in the
 * gradebook's group on the pair's date, counted once per (student, date, pair); hours are the mark's own
 * {@code absence_hours}, otherwise {@code AccountingQueries.hoursPerPair()}.
 *
 * <p>Averages follow {@link GradeAverages}: a grade counts as itself, a mark without a grade by its
 * {@link MarkAverageMode}, only in columns with {@code counts_in_average} that are not HIDDEN and not control
 * periods.
 */
public interface JournalQueries {

    /** Gradebooks of the group in the semester, by discipline id. */
    List<GradebookRef> gradebooksOfGroup(UUID groupId, UUID semesterId);

    /**
     * Gradebooks of the semester the teacher sees, with the role: owner (load or scheduled pairs), substitute (own
     * pairs whose access has not ended) or curator of the group. Sorted by gradebook id.
     */
    List<VisibleGradebook> gradebooksVisibleTo(UUID teacherId, UUID semesterId);

    /**
     * One row per (student, gradebook) of the group's gradebooks in the semester that has at least one cell. A
     * student without cells is absent (join with the roster for zero rows).
     */
    List<GradeAggregate> gradeAggregates(UUID groupId, UUID semesterId);

    /** Absences of the group's students in its gradebooks over the dates, by date, pair, student. */
    List<StudentAbsence> absenceHours(UUID groupId, LocalDate from, LocalDate to);

    /** Absences of one student over the dates in every group they belonged to, by date and pair. */
    List<StudentAbsence> studentAbsences(UUID studentId, LocalDate from, LocalDate to);

    /** The teacher's ACTIVE LESSON columns of the date without a cell, by pair. */
    List<PendingAttendance> pendingAttendance(UUID teacherId, LocalDate date);

    /** Every ACTIVE LESSON column of the date without a cell, by teacher and pair. */
    List<PendingAttendance> pendingAttendanceOn(LocalDate date);

    /** How full the gradebooks of the scope are over the dates; only gradebooks with pairs in the range. */
    List<FillStats> fillStats(FillScope scope, LocalDate from, LocalDate to);

    /**
     * Accounts that read the gradebook by relation: its owners, substitutes whose access has not ended, the
     * group's curator and, while {@code teachersSeeGroupJournals} is on, the group's other teachers in the semester
     * (VIEWER) (teachers without an account are skipped). Administrators are not listed: they read every
     * gradebook by role. Empty for an unknown gradebook.
     */
    Set<UUID> readersOf(UUID gradebookId);
}
