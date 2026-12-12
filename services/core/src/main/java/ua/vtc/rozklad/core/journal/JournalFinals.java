package ua.vtc.rozklad.core.journal;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.Collection;
import java.util.List;
import java.util.Objects;
import java.util.UUID;

/**
 * The semester finals of the journal for other modules (lane 3-1a, J-03; DEC-03): the final of every student of a
 * group's gradebooks, computed with the rules of the gradebook grid ({@code GradebookDto.finals}), and whether each
 * gradebook's statement is closed. Ids only. The caller does its own access check. A fixed number of statements
 * whatever the number of gradebooks (plus one per group for the roster).
 */
public interface JournalFinals {

    /**
     * The finals of the group's gradebooks in the semester: one per (gradebook, student) for every student in the
     * group on the final's date (the semester's last day), ordered by gradebook id, then student id. A student
     * without anything to count is listed as {@link Status#INCOMPLETE}.
     */
    List<StudentFinal> finalsOf(UUID groupId, UUID semesterId);

    /** Whether the statement of each gradebook of the groups in the semester is closed, ordered by gradebook id. */
    List<Closure> closedState(Collection<UUID> groupIds, UUID semesterId);

    /** The semester control of a gradebook: from its load (the strongest form of its items) or set on it. */
    enum Control {
        EXAM,
        CREDIT,
        NONE
    }

    /** How a final came about. */
    enum Status {
        /** By the formula. */
        COMPUTED,
        /** Set by hand in the final column, with a reason. */
        OVERRIDDEN,
        /** A retake liquidated the debt: the value is the retake's grade. */
        RETAKEN,
        /** «на»: the student is not certified (by the teacher, in the final column). */
        NOT_CERTIFIED,
        /** A part of the formula has no value yet (a КП without grades, no exam grade, nothing at all). */
        INCOMPLETE
    }

    /**
     * One student's final in one gradebook.
     *
     * @param value  the final in the gradebook's scale, a whole number ({@code null}: not certified or incomplete)
     * @param passed whether the final is satisfactory ({@code null} without a value; «зар»/«нз» for a credit)
     * @param closed the gradebook's statement is closed
     */
    record StudentFinal(UUID gradebookId, UUID disciplineId, UUID studentId, BigDecimal value, Status status,
                        Boolean passed, Control control, GradeScale scale, boolean closed) {

        public StudentFinal {
            Objects.requireNonNull(gradebookId, "gradebookId");
            Objects.requireNonNull(disciplineId, "disciplineId");
            Objects.requireNonNull(studentId, "studentId");
            Objects.requireNonNull(status, "status");
            Objects.requireNonNull(control, "control");
            Objects.requireNonNull(scale, "scale");
        }
    }

    /**
     * The statement state of one gradebook.
     *
     * @param closedAt when it was closed ({@code null}: open)
     * @param closedBy who closed it (the teacher's short name or «Адміністратор»; {@code null}: open)
     */
    record Closure(UUID gradebookId, UUID groupId, UUID disciplineId, Control control, Instant closedAt,
                   String closedBy) {

        public Closure {
            Objects.requireNonNull(gradebookId, "gradebookId");
            Objects.requireNonNull(groupId, "groupId");
            Objects.requireNonNull(disciplineId, "disciplineId");
            Objects.requireNonNull(control, "control");
        }

        public boolean closed() {
            return closedAt != null;
        }
    }
}
