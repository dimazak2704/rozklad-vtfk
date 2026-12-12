package ua.vtc.rozklad.core.journal;

import java.time.LocalDate;
import java.util.Collection;
import java.util.List;
import java.util.Objects;
import java.util.UUID;

/**
 * Read API of the journal's LESSON columns for the plan → timetable → journal reconciliation (J-10, «Стан
 * журналів»): every gradebook of the groups in the semester with each of its LESSON columns, whatever its state, and
 * how many cells the column holds. Ids only, no names, no access checks (callers do their own), one statement
 * whatever the number of gradebooks or columns.
 */
public interface JournalLessonColumns {

    /**
     * The gradebooks of the groups in the semester (a gradebook without LESSON columns too, with an empty list), by
     * group, discipline and id; the columns of each by date, pair and subgroup. Empty for no groups.
     */
    List<GradebookLessons> lessonColumns(UUID semesterId, Collection<UUID> groupIds);

    /** One gradebook with its LESSON columns. */
    record GradebookLessons(UUID gradebookId, UUID groupId, UUID disciplineId, List<LessonColumn> columns) {

        public GradebookLessons {
            Objects.requireNonNull(gradebookId, "gradebookId");
            Objects.requireNonNull(groupId, "groupId");
            Objects.requireNonNull(disciplineId, "disciplineId");
            columns = List.copyOf(columns);
        }
    }

    /**
     * One LESSON column (a pair of the timetable as the journal sees it).
     *
     * @param teacherId  who teaches the pair (the scheduled teacher or the substitute), {@code null} if unknown
     * @param subgroup   0 = the whole group
     * @param state      ACTIVE, HIDDEN (the teacher hid it, the pair still exists) or ORPHANED (the pair is gone,
     *                   the column is kept for its cells)
     * @param fromChange the pair was made by a change of the schedule (a substitution, an extra pair)
     * @param entries    cells of the column (a grade, a mark or a comment of any student)
     */
    record LessonColumn(UUID columnId, UUID teacherId, LocalDate date, int pair, int subgroup, ColumnState state,
                        boolean fromChange, int entries) {

        public LessonColumn {
            Objects.requireNonNull(columnId, "columnId");
            Objects.requireNonNull(date, "date");
            Objects.requireNonNull(state, "state");
        }
    }
}
