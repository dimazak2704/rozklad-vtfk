package ua.vtc.rozklad.core.substitution.internal.change;

import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.time.LocalDate;
import java.util.UUID;
import ua.vtc.rozklad.contracts.ChangeKind;
import ua.vtc.rozklad.core.shared.domain.ReasonCode;

/**
 * {@code POST /api/admin/changes}. Which of the optional ids are required depends on the kind
 * ({@link ChangeKindRules}); {@code pairTo} defaults to {@code pairFrom}, {@code subgroup} to the
 * original lesson's cohort (0 = whole group). {@code secondTeacherId} / {@code secondRoomId}: a
 * REPLACE_DISCIPLINE of a whole-group lesson by a discipline taught in subgroups (ЕУ → Ін.мова): subgroup 1
 * gets {@code newTeacherId} / {@code newRoomId}, subgroup 2 these (no room = none assigned yet).
 * {@code joinLessonId}: the reverse, a REPLACE_DISCIPLINE of one subgroup's lesson that also takes the other
 * subgroup's lesson at the same pair (Ін.мова «Крисак Л./Харченко О.» → ТМС): one whole-group lesson replaces both.
 * {@code acceptWarnings}: the dispatcher saw the SOFT conflicts (room too small, room of another type) and keeps
 * the change anyway; without it such a change is refused with 409 listing them. Hard conflicts refuse it always.
 */
@ValidChangeRequest
public record CreateChangeRequest(
        @NotNull ChangeKind kind,
        @NotNull LocalDate date,
        @NotNull @Min(1) @Max(8) Integer pairFrom,
        @Min(1) @Max(8) Integer pairTo,
        @NotNull UUID groupId,
        @Min(0) @Max(8) Integer subgroup,
        UUID originalLessonId,
        UUID newDisciplineId,
        UUID newTeacherId,
        UUID newRoomId,
        UUID swapLessonId,
        @NotNull ReasonCode reasonCode,
        @Size(max = 100) String reasonText,
        UUID absenceId,
        UUID secondTeacherId,
        UUID secondRoomId,
        UUID joinLessonId,
        Boolean acceptWarnings) {

    /** A change without the warnings accepted (the canonical form before {@code acceptWarnings}). */
    public CreateChangeRequest(ChangeKind kind, LocalDate date, Integer pairFrom, Integer pairTo, UUID groupId,
                               Integer subgroup, UUID originalLessonId, UUID newDisciplineId, UUID newTeacherId,
                               UUID newRoomId, UUID swapLessonId, ReasonCode reasonCode, String reasonText,
                               UUID absenceId, UUID secondTeacherId, UUID secondRoomId, UUID joinLessonId) {
        this(kind, date, pairFrom, pairTo, groupId, subgroup, originalLessonId, newDisciplineId, newTeacherId,
                newRoomId, swapLessonId, reasonCode, reasonText, absenceId, secondTeacherId, secondRoomId, joinLessonId,
                null);
    }

    /** A change without the split into subgroups. */
    public CreateChangeRequest(ChangeKind kind, LocalDate date, Integer pairFrom, Integer pairTo, UUID groupId,
                               Integer subgroup, UUID originalLessonId, UUID newDisciplineId, UUID newTeacherId,
                               UUID newRoomId, UUID swapLessonId, ReasonCode reasonCode, String reasonText,
                               UUID absenceId) {
        this(kind, date, pairFrom, pairTo, groupId, subgroup, originalLessonId, newDisciplineId, newTeacherId,
                newRoomId, swapLessonId, reasonCode, reasonText, absenceId, null, null, null, null);
    }

    /** A change that may split a whole-group pair into subgroups but joins none. */
    public CreateChangeRequest(ChangeKind kind, LocalDate date, Integer pairFrom, Integer pairTo, UUID groupId,
                               Integer subgroup, UUID originalLessonId, UUID newDisciplineId, UUID newTeacherId,
                               UUID newRoomId, UUID swapLessonId, ReasonCode reasonCode, String reasonText,
                               UUID absenceId, UUID secondTeacherId, UUID secondRoomId) {
        this(kind, date, pairFrom, pairTo, groupId, subgroup, originalLessonId, newDisciplineId, newTeacherId,
                newRoomId, swapLessonId, reasonCode, reasonText, absenceId, secondTeacherId, secondRoomId, null, null);
    }

    /** The dispatcher accepted the SOFT conflicts of this change ({@code null} = no). */
    public boolean warningsAccepted() {
        return Boolean.TRUE.equals(acceptWarnings);
    }

    public int lastPair() {
        return pairTo != null ? pairTo : pairFrom;
    }
}
