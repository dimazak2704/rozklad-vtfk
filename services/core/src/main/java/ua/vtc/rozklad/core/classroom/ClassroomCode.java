package ua.vtc.rozklad.core.classroom;

import java.util.Objects;
import java.util.UUID;

/**
 * The class of one gradebook as a group sees it: discipline, course name, enrolment code and link. Group-level data,
 * no student in it (ROADMAP §5.6: may go to the group's own chat as {@code CLASSROOM_CODES}).
 *
 * @param enrollmentCode {@code null} while Google has no code for the course (not active yet)
 */
public record ClassroomCode(UUID gradebookId, UUID disciplineId, String disciplineName, String courseName,
                            String enrollmentCode, String alternateLink, CourseState state) {

    public ClassroomCode {
        Objects.requireNonNull(gradebookId, "gradebookId");
        Objects.requireNonNull(disciplineId, "disciplineId");
        Objects.requireNonNull(state, "state");
    }
}
