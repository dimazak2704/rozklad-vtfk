package ua.vtc.rozklad.core.classroom.internal.gateway;

import java.util.List;
import java.util.Objects;
import java.util.function.Predicate;
import ua.vtc.rozklad.core.classroom.ClassroomLink.Course;
import ua.vtc.rozklad.core.classroom.ClassroomProvider;
import ua.vtc.rozklad.core.classroom.CuratorState;
import ua.vtc.rozklad.core.classroom.internal.gateway.ClassroomGatewayException.Reason;

/**
 * Provider {@code domain}: a Google Workspace service account with domain-wide delegation impersonates the gradebook
 * owner's college e-mail, so the owner owns the course and the course is created ACTIVE (a course an admin creates
 * for someone else starts PROVISIONED). Only a domain admin may add a teacher directly
 * ({@code courses.teachers.create}): with {@code app.classroom.admin-email} set the curator is added as that admin,
 * otherwise the owner sends the curator an invitation.
 */
public class DomainClassroomGateway implements ClassroomGateway {

    private final GoogleClassroomRest rest;
    private final ServiceAccountTokens tokens;
    private final Predicate<String> inDomain;
    private final String adminEmail;

    /**
     * @param inDomain   whether an e-mail belongs to the college's Workspace domain
     * @param adminEmail the admin to impersonate for {@code courses.teachers.create}, {@code null} to invite instead
     */
    public DomainClassroomGateway(GoogleClassroomRest rest, ServiceAccountTokens tokens, Predicate<String> inDomain,
                                  String adminEmail) {
        this.rest = Objects.requireNonNull(rest, "rest");
        this.tokens = Objects.requireNonNull(tokens, "tokens");
        this.inDomain = Objects.requireNonNull(inDomain, "inDomain");
        this.adminEmail = adminEmail;
    }

    @Override
    public ClassroomProvider provider() {
        return ClassroomProvider.DOMAIN;
    }

    @Override
    public Course create(Actor actor, CourseDraft draft) {
        return rest.create(tokenOf(actor), draft);
    }

    @Override
    public Course get(Actor actor, String idOrAlias) {
        return rest.get(tokenOf(actor), idOrAlias);
    }

    @Override
    public List<Course> teacherCourses(Actor actor) {
        return rest.teacherCourses(tokenOf(actor));
    }

    @Override
    public CuratorState addCoTeacher(Actor actor, String courseId, String email) {
        if (adminEmail != null) {
            rest.addTeacher(tokens.tokenFor(adminEmail), courseId, email);
            return CuratorState.ADDED;
        }
        rest.inviteTeacher(tokenOf(actor), courseId, email);
        return CuratorState.INVITED;
    }

    private String tokenOf(Actor actor) {
        if (actor == null || actor.email() == null || !inDomain.test(actor.email())) {
            throw new ClassroomGatewayException(Reason.ACTOR_EMAIL, 0,
                    "the teacher has no e-mail in the college's Workspace domain");
        }
        return tokens.tokenFor(actor.email());
    }
}
