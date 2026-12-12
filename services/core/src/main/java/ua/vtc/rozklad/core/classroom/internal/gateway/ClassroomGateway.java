package ua.vtc.rozklad.core.classroom.internal.gateway;

import java.util.List;
import java.util.Objects;
import java.util.UUID;
import ua.vtc.rozklad.core.classroom.ClassroomLink.Course;
import ua.vtc.rozklad.core.classroom.ClassroomProvider;
import ua.vtc.rozklad.core.classroom.CuratorState;

/**
 * Port to Google Classroom (DEC-44). The module only creates courses, adds co-teachers (or invites them) and reads
 * courses; it never edits or deletes one. Every failure is a {@link ClassroomGatewayException} with a
 * {@link ClassroomGatewayException.Reason}; tokens, keys and Google's free-text messages are never logged.
 */
public interface ClassroomGateway {

    ClassroomProvider provider();

    /**
     * Creates an ACTIVE course owned by the actor ({@code ownerId = "me"}) under the project alias.
     *
     * @throws ClassroomGatewayException {@code ALREADY_EXISTS} when a course with the alias exists (read it with
     *                                   {@link #get}); any other reason as mapped from Google
     */
    Course create(Actor actor, CourseDraft draft);

    /** The course by Classroom id or alias, as the actor sees it. */
    Course get(Actor actor, String idOrAlias);

    /** ACTIVE and PROVISIONED courses the actor teaches ({@code courses.list?teacherId=me}), every page. */
    List<Course> teacherCourses(Actor actor);

    /**
     * Makes the user a co-teacher of the course: directly when the provider may (a domain admin), otherwise by an
     * invitation. «Already a teacher» and «already invited» count as done.
     *
     * @return {@link CuratorState#ADDED} or {@link CuratorState#INVITED}
     */
    CuratorState addCoTeacher(Actor actor, String courseId, String email);

    /**
     * Whom a call acts for: the account (the teacher's grant) and the college e-mail (impersonated by the domain
     * provider). Either may be missing for a provider that does not need it.
     */
    record Actor(UUID accountId, String email) {
    }

    /** A new course: the project alias ({@code p:…}), the name and the section. */
    record CourseDraft(String alias, String name, String section) {

        public CourseDraft {
            Objects.requireNonNull(alias, "alias");
            Objects.requireNonNull(name, "name");
            if (!alias.startsWith("p:")) {
                throw new IllegalArgumentException("A course alias of the system is project-scoped (p:…): " + alias);
            }
        }
    }
}
