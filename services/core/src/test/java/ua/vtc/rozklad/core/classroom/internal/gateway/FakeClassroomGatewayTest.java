package ua.vtc.rozklad.core.classroom.internal.gateway;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.util.UUID;
import org.junit.jupiter.api.Test;
import ua.vtc.rozklad.core.classroom.ClassroomLink.Course;
import ua.vtc.rozklad.core.classroom.CuratorState;
import ua.vtc.rozklad.core.classroom.internal.gateway.ClassroomGateway.Actor;
import ua.vtc.rozklad.core.classroom.internal.gateway.ClassroomGatewayException.Reason;

/** The fake provider («демо-Classroom») keeps the contract and is deterministic. */
class FakeClassroomGatewayTest extends ClassroomGatewayContract {

    private final FakeClassroomGateway fake = new FakeClassroomGateway();

    @Override
    protected ClassroomGateway gateway() {
        return fake;
    }

    @Override
    protected String foreignCourseOfOwner() {
        return fake.teacherCourses(owner()).getFirst().id();
    }

    @Override
    protected CuratorState expectedCuratorState() {
        return CuratorState.ADDED;
    }

    @Test
    void idsAndCodesDependOnlyOnTheAlias() {
        String alias = "p:rozklad-" + UUID.randomUUID();
        Course first = fake.create(owner(), draft(alias));
        fake.reset();
        Course again = new FakeClassroomGateway().create(owner(), draft(alias));

        assertThat(again.id()).isEqualTo(first.id()).matches("[1-9][0-9]{11}");
        assertThat(again.enrollmentCode()).isEqualTo(first.enrollmentCode()).matches("[a-z2-9]{7}");
        assertThat(again.alternateLink()).isEqualTo(first.alternateLink());
    }

    @Test
    void eachTeacherHasTwoDemoCoursesAndSeesOnlyOwnCreatedOnes() {
        Course mine = fake.create(owner(), draft("p:rozklad-" + UUID.randomUUID()));
        Actor other = new Actor(UUID.randomUUID(), "other@college.test");

        assertThat(fake.teacherCourses(owner())).hasSize(3).extracting(Course::id).contains(mine.id());
        assertThat(fake.teacherCourses(other)).hasSize(2).extracting(Course::name)
                .allMatch(name -> name.startsWith("Демо-клас"));
        assertThat(fake.teacherCourses(new Actor(null, null))).isEmpty();
    }

    @Test
    void aPlannedFailureHitsTheNextCreateOfTheAliasOnce() {
        String alias = "p:rozklad-" + UUID.randomUUID();
        fake.failNext(alias, Reason.RATE_LIMITED);

        assertThatThrownBy(() -> fake.create(owner(), draft(alias)))
                .isInstanceOfSatisfying(ClassroomGatewayException.class, e -> {
                    assertThat(e.reason()).isEqualTo(Reason.RATE_LIMITED);
                    assertThat(e.status()).isEqualTo(429);
                    assertThat(e.stopsBatch()).isTrue();
                });
        assertThat(fake.create(owner(), draft(alias)).id()).isNotBlank();
    }
}
