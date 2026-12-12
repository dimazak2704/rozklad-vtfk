package ua.vtc.rozklad.core.classroom;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.Table;
import java.util.Objects;
import java.util.UUID;
import ua.vtc.rozklad.core.shared.domain.BaseEntity;

/**
 * The Google Classroom course of one gradebook ({@code classroom_link}, V2_900, DEC-44). Created by the gradebook's
 * owner (a new course or an existing one they teach), read by the owner, the group's curator, the group's other
 * teachers (VIEWER) and the admin. Deleting the row unlinks the course; the course in Google stays as it is. The
 * enrolment code is group-level, not personal (ROADMAP §5.6).
 */
@Entity
@Table(name = "classroom_link")
public class ClassroomLink extends BaseEntity {

    /** Google's limit on a course name. */
    public static final int NAME_MAX = 750;

    @Column(name = "gradebook_id", nullable = false, updatable = false)
    private UUID gradebookId;

    @Column(name = "semester_id", nullable = false, updatable = false)
    private UUID semesterId;

    @Column(name = "group_id", nullable = false, updatable = false)
    private UUID groupId;

    @Column(name = "discipline_id", nullable = false, updatable = false)
    private UUID disciplineId;

    @Column(name = "course_id", nullable = false, length = 64)
    private String courseId;

    @Column(name = "alias", length = 256)
    private String alias;

    @Column(name = "course_name", nullable = false, length = NAME_MAX)
    private String courseName;

    @Column(name = "enrollment_code", length = 32)
    private String enrollmentCode;

    @Column(name = "alternate_link", length = 2048)
    private String alternateLink;

    @Enumerated(EnumType.STRING)
    @Column(name = "course_state", nullable = false, length = 16)
    private CourseState courseState;

    @Enumerated(EnumType.STRING)
    @Column(name = "provider", nullable = false, length = 16, updatable = false)
    private ClassroomProvider provider;

    @Column(name = "owner_teacher_id", updatable = false)
    private UUID ownerTeacherId;

    @Column(name = "owner_email", length = 254, updatable = false)
    private String ownerEmail;

    @Enumerated(EnumType.STRING)
    @Column(name = "curator_state", nullable = false, length = 16)
    private CuratorState curatorState;

    @Column(name = "created_by", nullable = false, length = 100, updatable = false)
    private String createdBy;

    protected ClassroomLink() {
    }

    /**
     * @param gradebook the gradebook (its semester, group and discipline never change)
     * @param alias     the project alias for a course the system created, {@code null} for a linked existing course
     */
    public ClassroomLink(Gradebook gradebook, Course course, String alias, ClassroomProvider provider,
                         UUID ownerTeacherId, String ownerEmail, CuratorState curatorState, String createdBy) {
        Objects.requireNonNull(gradebook, "gradebook");
        this.gradebookId = gradebook.id();
        this.semesterId = gradebook.semesterId();
        this.groupId = gradebook.groupId();
        this.disciplineId = gradebook.disciplineId();
        this.alias = alias;
        this.provider = Objects.requireNonNull(provider, "provider");
        this.ownerTeacherId = ownerTeacherId;
        this.ownerEmail = ownerEmail;
        this.curatorState = Objects.requireNonNull(curatorState, "curatorState");
        this.createdBy = Objects.requireNonNull(createdBy, "createdBy");
        refresh(course);
    }

    /** Google's current view of the course (name, code, link, state). */
    public final void refresh(Course course) {
        Objects.requireNonNull(course, "course");
        this.courseId = course.id();
        this.courseName = course.name();
        this.enrollmentCode = course.enrollmentCode();
        this.alternateLink = course.alternateLink();
        this.courseState = course.state();
    }

    public UUID getGradebookId() {
        return gradebookId;
    }

    public UUID getSemesterId() {
        return semesterId;
    }

    public UUID getGroupId() {
        return groupId;
    }

    public UUID getDisciplineId() {
        return disciplineId;
    }

    public String getCourseId() {
        return courseId;
    }

    public String getAlias() {
        return alias;
    }

    public String getCourseName() {
        return courseName;
    }

    public String getEnrollmentCode() {
        return enrollmentCode;
    }

    public String getAlternateLink() {
        return alternateLink;
    }

    public CourseState getCourseState() {
        return courseState;
    }

    public ClassroomProvider getProvider() {
        return provider;
    }

    public UUID getOwnerTeacherId() {
        return ownerTeacherId;
    }

    public String getOwnerEmail() {
        return ownerEmail;
    }

    public CuratorState getCuratorState() {
        return curatorState;
    }

    public String getCreatedBy() {
        return createdBy;
    }

    /** The ids of a gradebook the link copies (from {@code GradebookRef}). */
    public record Gradebook(UUID id, UUID semesterId, UUID groupId, UUID disciplineId) {

        public Gradebook {
            Objects.requireNonNull(id, "id");
            Objects.requireNonNull(semesterId, "semesterId");
            Objects.requireNonNull(groupId, "groupId");
            Objects.requireNonNull(disciplineId, "disciplineId");
        }
    }

    /**
     * A Google course as the module keeps it: Classroom's id, name, enrolment code (read-only in Google, may be
     * absent while the course is not active), web link and state.
     */
    public record Course(String id, String name, String enrollmentCode, String alternateLink, CourseState state) {

        public Course {
            if (id == null || id.isBlank()) {
                throw new IllegalArgumentException("A course needs an id");
            }
            name = name == null || name.isBlank() ? id : truncate(name.strip());
            enrollmentCode = enrollmentCode == null || enrollmentCode.isBlank() ? null : enrollmentCode;
            alternateLink = alternateLink == null || alternateLink.isBlank() ? null : alternateLink;
            state = state == null ? CourseState.UNKNOWN : state;
        }

        private static String truncate(String value) {
            return value.length() <= NAME_MAX ? value : value.substring(0, NAME_MAX);
        }
    }
}
