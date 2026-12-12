package ua.vtc.rozklad.core.journal;

import java.time.LocalDate;
import java.util.Collection;
import java.util.List;
import java.util.Objects;
import java.util.UUID;

/**
 * Group-wide student labels for other modules (the curator, C-05): a label put on a student in every gradebook of
 * the group ({@code journal_student_label.gradebook_id} null), as the gradebook owner can already do from the grid.
 * The gradebooks of the group show it in their legend and ETag at once.
 *
 * <p>Callers do their own access checks: these methods answer for any group. Writes are audited (CONFIG) in every
 * gradebook of the group in the semester, bump their revisions and publish {@link JournalEntriesChanged} with
 * {@link JournalChangeSource#STUDENT_LABEL} for each, inside the caller's transaction.
 */
public interface JournalStudentLabels {

    /**
     * Active STUDENT labels the actor may put: the college's and, with a {@code teacherId}, the teacher's own; by
     * position and name. One statement.
     */
    List<Option> options(UUID teacherId);

    /**
     * Labels on students of the group sharing a day with {@code [from, to]}: group-wide ones and those of single
     * gradebooks ({@link Placed#gradebookId()} set), by student, start and id. One statement.
     */
    List<Placed> ofGroup(UUID groupId, LocalDate from, LocalDate to);

    /** {@link #ofGroup} restricted to the students; empty input reads nothing. One statement. */
    List<Placed> ofStudents(UUID groupId, Collection<UUID> studentIds, LocalDate from, LocalDate to);

    /**
     * Puts a group-wide label on a student.
     *
     * @throws ua.vtc.rozklad.core.shared.error.FieldValidationException the label is not an active STUDENT label
     *         the actor may use, the dates are upside down or outside the semester, or the student is not in the
     *         group then
     * @throws ua.vtc.rozklad.core.shared.error.BusinessRuleException 422 {@code GROUP_LABEL_NO_GRADEBOOKS}: the
     *         group has no gradebook in the semester (nobody would see the label)
     */
    Placed put(Write write, Actor actor);

    /**
     * Changes a group-wide label of the group; the student never changes.
     *
     * @throws ua.vtc.rozklad.core.shared.error.NotFoundException no such group-wide label in the group
     * @throws org.springframework.dao.OptimisticLockingFailureException 409 when {@code version} is stale
     */
    Placed change(UUID id, long version, Write write, Actor actor);

    /**
     * Removes a group-wide label of the group.
     *
     * @throws ua.vtc.rozklad.core.shared.error.NotFoundException no such group-wide label in the group
     * @throws org.springframework.dao.OptimisticLockingFailureException 409 when {@code version} is stale
     */
    void remove(UUID groupId, UUID semesterId, UUID id, long version, Actor actor);

    /** A label of the dictionary that may be put on a student. {@code teacherOwned}: the teacher's own label. */
    record Option(UUID id, String name, String meaning, String colorToken, boolean visibleToStudent,
                  boolean teacherOwned) {

        public Option {
            Objects.requireNonNull(id, "id");
            Objects.requireNonNull(name, "name");
            Objects.requireNonNull(meaning, "meaning");
        }
    }

    /**
     * A label on a student, with what its dictionary entry says.
     *
     * @param gradebookId  {@code null} for a group-wide label; otherwise the one gradebook it is shown in
     * @param disciplineId the discipline of that gradebook; {@code null} for a group-wide label
     * @param validTo      {@code null}: no end
     */
    record Placed(UUID id, UUID studentId, UUID groupId, UUID gradebookId, UUID disciplineId, UUID labelId,
                  String name, String meaning, String colorToken, boolean visibleToStudent, LocalDate validFrom,
                  LocalDate validTo, long version) {

        public Placed {
            Objects.requireNonNull(id, "id");
            Objects.requireNonNull(studentId, "studentId");
            Objects.requireNonNull(groupId, "groupId");
            Objects.requireNonNull(labelId, "labelId");
            Objects.requireNonNull(validFrom, "validFrom");
        }

        public boolean groupWide() {
            return gradebookId == null;
        }
    }

    /**
     * What to write. {@code studentId} is read by {@link #put} only; {@code validFrom} {@code null} = the semester
     * start; {@code validTo} {@code null} = no end.
     */
    record Write(UUID groupId, UUID semesterId, UUID studentId, UUID labelId, LocalDate validFrom,
                 LocalDate validTo) {

        public Write {
            Objects.requireNonNull(groupId, "groupId");
            Objects.requireNonNull(semesterId, "semesterId");
        }
    }

    /**
     * Who writes, as the audit names them.
     *
     * @param name      the teacher's short name, or «Адміністратор»
     * @param teacherId the teacher linked to the account ({@code null} for an admin without one): their own labels
     *                  are allowed
     */
    record Actor(String name, UUID accountId, UUID teacherId) {

        public Actor {
            Objects.requireNonNull(name, "name");
        }
    }
}
