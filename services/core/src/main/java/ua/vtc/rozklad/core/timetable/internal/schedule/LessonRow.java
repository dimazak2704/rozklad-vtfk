package ua.vtc.rozklad.core.timetable.internal.schedule;

import java.time.Instant;
import java.time.LocalDate;
import java.util.UUID;
import ua.vtc.rozklad.contracts.Parity;
import ua.vtc.rozklad.core.catalog.DisciplineRef;
import ua.vtc.rozklad.core.catalog.GroupRef;
import ua.vtc.rozklad.core.catalog.RoomRef;
import ua.vtc.rozklad.core.catalog.TeacherRef;
import ua.vtc.rozklad.core.timetable.LessonOrigin;
import ua.vtc.rozklad.core.timetable.LessonStatus;

/**
 * A dated lesson joined with its catalog references and the change that created, modified or
 * cancelled it (change columns are {@code null} for a lesson of the base timetable). A cancelled
 * lesson shows the applied change that cancelled it, a scheduled one the change that created it;
 * {@code createdBy} is always the creating change ({@code lesson.change_id}); {@code templateParity} is the
 * parity of the template lesson the row was materialised from ({@code null} without one). {@code start} is set for
 * a lesson corrections changed again: its {@code change} replaced only the previous version of the lesson.
 * {@code laterInSubgroups}: a cancelled lesson of the whole group after which each of the subgroups got its own lesson
 * of the discipline in the same pair; the rows of a teacher or a room hold only one of them.
 */
record LessonRow(
        UUID id,
        LocalDate date,
        int pair,
        int subgroup,
        LessonStatus status,
        LessonOrigin origin,
        boolean online,
        Instant updatedAt,
        GroupRef group,
        DisciplineRef discipline,
        TeacherRef teacher,
        RoomRef room,
        Change change,
        UUID createdBy,
        Parity templateParity,
        boolean laterInSubgroups,
        Start start) {

    boolean scheduled() {
        return status == LessonStatus.SCHEDULED;
    }

    UUID changeId() {
        return change == null ? null : change.id();
    }

    /** The change that says what the lesson is and why: the last one, unless it only moved it to another room. */
    Change decision() {
        return start != null && start.decision() != null ? start.decision() : change;
    }

    LessonRow withStart(Start first) {
        return new LessonRow(id, date, pair, subgroup, status, origin, online, updatedAt, group, discipline, teacher,
                room, change, createdBy, templateParity, laterInSubgroups, first);
    }

    /**
     * Change columns: kind and reason as stored by the substitution module, the original lesson's
     * discipline, teacher and room, its pair ({@code originalPair}) and, for a SWAP, the pair of the
     * lesson that was moved ({@code swapPair}).
     */
    record Change(UUID id, String kind, String reasonCode, String reasonText, int pairFrom, int pairTo,
                  DisciplineRef originalDiscipline, TeacherRef originalTeacher, RoomRef originalRoom,
                  Integer originalPair, Integer swapPair) {
    }

    /**
     * The lesson a chain of changes began with: the one of the timetable, or an additional pair or a block when an
     * order had added the lesson. {@code decision}: the last change of the chain that was about more than the room,
     * without the lesson it replaced ({@code null} when only the room changed). {@code merged}: the subgroups were
     * merged on the way.
     */
    record Start(LessonOrigin origin, int subgroup, DisciplineRef discipline, TeacherRef teacher, RoomRef room,
                 Change decision, boolean merged) {
    }
}
