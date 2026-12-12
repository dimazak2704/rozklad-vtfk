package ua.vtc.rozklad.core.journal;

import java.util.List;
import java.util.Optional;
import java.util.UUID;

/**
 * The journal as one student sees it (S-05, S-06), for the student cabinet and the student's own notifications.
 * Every method answers for the given student only: other students' cells never leave it. The caller passes the
 * signed-in student's id ({@code contingent.CurrentStudent}); these methods do no account checks.
 *
 * <p>What a student sees (DEC-16): grades, marks, control period columns and topics of the pairs, in the columns of
 * their group while they belonged to it and, for a subgroup column, of their own subgroup on its date. Hidden
 * columns and columns dated after today (Kyiv) are left out. A teacher's comment is shown only when it is
 * {@code commentPublic}, a label only when it is {@code visibleToStudent}; a cell that holds nothing else the student
 * may see is left out entirely. No names of people are returned.
 *
 * <p>Each call reads a fixed number of statements (at most four) whatever the size of the journal.
 */
public interface StudentJournalQueries {

    /**
     * The gradebooks of the semester in the groups the student belonged to during it (a transfer gives both
     * groups'), each with the student's own summary by {@link GradeAverages}, by discipline id. Empty for an
     * unknown student or semester.
     */
    List<StudentGradebook> studentGradebooks(UUID studentId, UUID semesterId);

    /**
     * The student's own view of one gradebook. Empty when the gradebook does not exist or the student never
     * belonged to its group during its semester (a caller answers 404, never 403).
     */
    Optional<StudentGradebookEntries> studentEntries(UUID studentId, UUID gradebookId);

    /**
     * The student's absences in the semester up to today, by date and pair, with {@code excused} from the mark
     * (the rules of {@link JournalQueries#studentAbsences}). Empty for an unknown semester or one not started yet.
     */
    List<StudentAbsence> studentAbsences(UUID studentId, UUID semesterId);
}
