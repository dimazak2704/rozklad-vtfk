package ua.vtc.rozklad.core.classroom.internal.gateway;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.util.UUID;
import org.junit.jupiter.api.Test;
import ua.vtc.rozklad.core.classroom.ClassroomLink.Course;
import ua.vtc.rozklad.core.classroom.CourseState;
import ua.vtc.rozklad.core.classroom.CuratorState;
import ua.vtc.rozklad.core.classroom.internal.gateway.ClassroomGateway.Actor;
import ua.vtc.rozklad.core.classroom.internal.gateway.ClassroomGateway.CourseDraft;
import ua.vtc.rozklad.core.classroom.internal.gateway.ClassroomGatewayException.Reason;

/**
 * What the module relies on from every {@link ClassroomGateway} provider: a course created under a project alias is
 * ACTIVE with a code and a link, a second create of the alias is {@code ALREADY_EXISTS} and the alias still reads the
 * same course, an unknown course is {@code NOT_FOUND}, the teacher's list holds created and other courses, and a
 * curator can be made a co-teacher. Run against the fake provider and against the real ones over recorded HTTP.
 */
abstract class ClassroomGatewayContract {

    protected static final String OWNER_EMAIL = "owner@college.test";
    protected static final UUID OWNER_ACCOUNT = UUID.fromString("a0000000-0000-4000-8000-0000000000c1");

    protected abstract ClassroomGateway gateway();

    /** The gradebook owner the gateway acts for. */
    protected Actor owner() {
        return new Actor(OWNER_ACCOUNT, OWNER_EMAIL);
    }

    /** A course the owner teaches that the system did not create. */
    protected abstract String foreignCourseOfOwner();

    protected abstract CuratorState expectedCuratorState();

    @Test
    void aCourseCreatedUnderAnAliasIsActiveWithACodeAndALink() {
        Course course = gateway().create(owner(), draft("p:rozklad-" + UUID.randomUUID()));

        assertThat(course.id()).isNotBlank();
        assertThat(course.name()).isEqualTo("Сучасні технології проєктування · 4КІ1 · 2026/27");
        assertThat(course.state()).isEqualTo(CourseState.ACTIVE);
        assertThat(course.enrollmentCode()).isNotBlank();
        assertThat(course.alternateLink()).startsWith("https://classroom.google.com/c/");
    }

    @Test
    void aSecondCreateOfTheAliasIsAlreadyExistsAndTheAliasReadsTheSameCourse() {
        String alias = "p:rozklad-" + UUID.randomUUID();
        Course created = gateway().create(owner(), draft(alias));

        assertThatThrownBy(() -> gateway().create(owner(), draft(alias)))
                .isInstanceOfSatisfying(ClassroomGatewayException.class,
                        e -> assertThat(e.reason()).isEqualTo(Reason.ALREADY_EXISTS));
        assertThat(gateway().get(owner(), alias).id()).isEqualTo(created.id());
        assertThat(gateway().get(owner(), created.id()).enrollmentCode()).isEqualTo(created.enrollmentCode());
    }

    @Test
    void anUnknownCourseIsNotFound() {
        assertThatThrownBy(() -> gateway().get(owner(), "p:rozklad-" + UUID.randomUUID()))
                .isInstanceOfSatisfying(ClassroomGatewayException.class, e -> {
                    assertThat(e.reason()).isEqualTo(Reason.NOT_FOUND);
                    assertThat(e.stopsBatch()).isFalse();
                });
    }

    @Test
    void theTeachersListHoldsCreatedAndOtherCourses() {
        String foreign = foreignCourseOfOwner();
        Course created = gateway().create(owner(), draft("p:rozklad-" + UUID.randomUUID()));

        assertThat(gateway().teacherCourses(owner())).extracting(Course::id).contains(foreign, created.id());
    }

    @Test
    void theCuratorBecomesACoTeacher() {
        Course created = gateway().create(owner(), draft("p:rozklad-" + UUID.randomUUID()));

        assertThat(gateway().addCoTeacher(owner(), created.id(), "curator@college.test"))
                .isEqualTo(expectedCuratorState());
        // повторно: учитель уже є або запрошення вже надіслано, це не помилка
        assertThat(gateway().addCoTeacher(owner(), created.id(), "curator@college.test"))
                .isEqualTo(expectedCuratorState());
    }

    protected static CourseDraft draft(String alias) {
        return new CourseDraft(alias, "Сучасні технології проєктування · 4КІ1 · 2026/27", "4КІ1");
    }
}
