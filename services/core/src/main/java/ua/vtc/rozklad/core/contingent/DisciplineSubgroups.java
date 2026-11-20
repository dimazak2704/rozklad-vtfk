package ua.vtc.rozklad.core.contingent;

import java.time.LocalDate;
import java.util.List;
import java.util.UUID;

/**
 * Subgroups of one discipline of a group in a semester, for the journal's owner endpoint (design §11.12): the rows
 * read and written are the discipline's own; a student without them falls back to the default rows. The rules,
 * history and errors are those of the admin's {@code /student-subgroups} (field errors are named
 * {@code items[i].studentId}, {@code items[i].subgroupNumber}, {@code from}).
 */
public interface DisciplineSubgroups {

    /**
     * The discipline's rows of the group in the semester, plus the default rows of the students who have no row of
     * the discipline; history included, by student and start.
     */
    List<Row> rows(UUID semesterId, UUID groupId, UUID disciplineId);

    /**
     * Sets the subgroup of each student for the discipline from {@code from} ({@code null} = the semester start);
     * {@code subgroupNumber} {@code null} takes the student out of the split. Repeating a request changes nothing.
     *
     * @return {@link #rows} after the change
     */
    List<Row> assign(UUID semesterId, UUID groupId, UUID disciplineId, LocalDate from, List<Item> items);

    /** One stored row: {@code disciplineId} {@code null} = the default for every split discipline. */
    record Row(UUID id, UUID studentId, UUID disciplineId, int subgroupNumber, LocalDate validFrom,
               LocalDate validTo) {
    }

    /** A student's subgroup for the discipline; {@code null} = not in a subgroup. */
    record Item(UUID studentId, Integer subgroupNumber) {
    }
}
