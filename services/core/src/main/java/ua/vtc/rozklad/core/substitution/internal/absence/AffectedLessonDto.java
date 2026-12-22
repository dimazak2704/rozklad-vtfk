package ua.vtc.rozklad.core.substitution.internal.absence;

import java.time.LocalDate;
import java.util.UUID;
import ua.vtc.rozklad.contracts.ChangeKind;
import ua.vtc.rozklad.contracts.ChangeStatus;
import ua.vtc.rozklad.core.timetable.LessonView;

/**
 * Element of {@code GET /api/admin/absences/{id}/affected}: the date and a lesson of the absent teacher and
 * the latest decision about it ({@code null} or DECLINED = still needs a decision). {@link LessonView} has no
 * date, and an absence may span several days, so the date is given per item. An open (DRAFT, PENDING_CONFIRMATION,
 * CONFIRMED) {@code decision} with {@code asSubstitute == false} does not answer the absence when its kind is
 * ROOM_CHANGE or when it assigns an absent teacher ({@code ChangeDto.assignedTeacherAbsent}: the absent teacher himself
 * with another discipline, or a substitute who is absent too): it is cancelled before another decision is made.
 * <p>
 * {@code asSubstitute == true} (additive): the absent teacher is not the lesson's teacher but the
 * substitute of the open change {@code decision}; that change can no longer happen (it cannot be
 * confirmed or published, 409 UNAVAILABLE) and the lesson needs a new decision once it is cancelled. The same lesson
 * is then listed twice when its own teacher is absent too: in his absence with {@code asSubstitute == false}, in the
 * substitute's with {@code true}, both with the same {@code decision}. One change may also be the decision of two
 * lessons of one absence (a swap or merge that gives the absent teacher a pair and takes his own off).
 */
public record AffectedLessonDto(LocalDate date, LessonView lesson, Decision decision, boolean asSubstitute) {

    public record Decision(UUID changeId, ChangeStatus status, ChangeKind kind) {
    }
}
