package ua.vtc.rozklad.core.journal;

import java.time.LocalDate;
import java.util.List;
import java.util.Objects;
import java.util.UUID;

/**
 * College-wide read of one date of the journal for the curator's daily summary (ROADMAP 3-3a, C-07): what the
 * teachers wrote at the pairs of the date in every group, in one statement whatever the number of groups (plus the
 * hours of a pair when a mark has none of its own). Ids only, as {@link JournalQueries}; callers do their own access
 * checks.
 *
 * <p>Rules: a cell counts in an ACTIVE LESSON column dated {@code date}, inside a membership span of the student in
 * the gradebook's group on that date. Absences follow {@link JournalQueries}: an absence mark, once per (student,
 * pair) with the most hours, excused when any of its columns holds an excused mark. Grades are the numeric values of
 * those cells with the gradebook's effective scale.
 */
public interface JournalDayActivity {

    /** The absences and grades of the pairs dated {@code date} in every group, by group, pair and student. */
    DayActivity lessonsOn(LocalDate date);

    /** What the pairs of one date hold across the college. */
    record DayActivity(LocalDate date, List<GroupAbsence> absences, List<GroupGrade> grades) {

        public DayActivity {
            Objects.requireNonNull(date, "date");
            absences = List.copyOf(absences);
            grades = List.copyOf(grades);
        }
    }

    /** An absence of a student at a pair of the group's gradebook. */
    record GroupAbsence(UUID groupId, StudentAbsence absence) {

        public GroupAbsence {
            Objects.requireNonNull(groupId, "groupId");
            Objects.requireNonNull(absence, "absence");
        }
    }

    /** A grade of a student at a pair; {@code unsatisfactory} at or below the scale's {@link GradeScale#unsatisfactoryMax()}. */
    record GroupGrade(UUID groupId, UUID studentId, UUID gradebookId, UUID disciplineId, int pair, int grade,
                      GradeScale scale) {

        public GroupGrade {
            Objects.requireNonNull(groupId, "groupId");
            Objects.requireNonNull(studentId, "studentId");
            Objects.requireNonNull(gradebookId, "gradebookId");
            Objects.requireNonNull(disciplineId, "disciplineId");
            Objects.requireNonNull(scale, "scale");
        }

        public boolean unsatisfactory() {
            return grade <= scale.unsatisfactoryMax();
        }
    }
}
