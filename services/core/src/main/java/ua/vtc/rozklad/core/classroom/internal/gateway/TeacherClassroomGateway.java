package ua.vtc.rozklad.core.classroom.internal.gateway;

import java.util.List;
import java.util.Objects;
import java.util.UUID;
import java.util.function.Function;
import ua.vtc.rozklad.core.classroom.ClassroomLink.Course;
import ua.vtc.rozklad.core.classroom.ClassroomProvider;
import ua.vtc.rozklad.core.classroom.CuratorState;
import ua.vtc.rozklad.core.classroom.internal.gateway.ClassroomGatewayException.Reason;

/**
 * Provider {@code teacher}: calls Classroom with the teacher's own grant (auth, lane 3-8c). The teacher is not an
 * admin, so the curator always gets an invitation. A 401 from Google forgets the cached token: the teacher may have
 * disconnected Classroom in the meantime.
 */
public class TeacherClassroomGateway implements ClassroomGateway {

    private final GoogleClassroomRest rest;
    private final AuthClassroomTokens tokens;

    public TeacherClassroomGateway(GoogleClassroomRest rest, AuthClassroomTokens tokens) {
        this.rest = Objects.requireNonNull(rest, "rest");
        this.tokens = Objects.requireNonNull(tokens, "tokens");
    }

    @Override
    public ClassroomProvider provider() {
        return ClassroomProvider.TEACHER;
    }

    @Override
    public Course create(Actor actor, CourseDraft draft) {
        return withToken(actor, token -> rest.create(token, draft));
    }

    @Override
    public Course get(Actor actor, String idOrAlias) {
        return withToken(actor, token -> rest.get(token, idOrAlias));
    }

    @Override
    public List<Course> teacherCourses(Actor actor) {
        return withToken(actor, rest::teacherCourses);
    }

    @Override
    public CuratorState addCoTeacher(Actor actor, String courseId, String email) {
        withToken(actor, token -> {
            rest.inviteTeacher(token, courseId, email);
            return null;
        });
        return CuratorState.INVITED;
    }

    private <T> T withToken(Actor actor, Function<String, T> call) {
        UUID account = actor == null ? null : actor.accountId();
        if (account == null) {
            throw new ClassroomGatewayException(Reason.GRANT_REQUIRED, 0, "no account to take the grant of");
        }
        try {
            return call.apply(tokens.tokenFor(account));
        } catch (ClassroomGatewayException e) {
            if (e.reason() == Reason.UNAUTHORIZED) {
                tokens.forget(account);
            }
            throw e;
        }
    }
}
