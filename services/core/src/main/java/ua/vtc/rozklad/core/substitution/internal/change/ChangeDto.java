package ua.vtc.rozklad.core.substitution.internal.change;

import com.fasterxml.jackson.annotation.JsonProperty;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
import ua.vtc.rozklad.contracts.ChangeKind;
import ua.vtc.rozklad.contracts.ChangeStatus;
import ua.vtc.rozklad.contracts.ConfirmationDecision;
import ua.vtc.rozklad.core.catalog.DisciplineRef;
import ua.vtc.rozklad.core.catalog.GroupRef;
import ua.vtc.rozklad.core.catalog.RoomRef;
import ua.vtc.rozklad.core.catalog.TeacherRef;
import ua.vtc.rozklad.core.shared.domain.ReasonCode;
import ua.vtc.rozklad.core.substitution.ApprovalMode;

/**
 * {@code ChangeDto} of CONTRACTS.md §2. Additive fields (CHANGELOG-CONTRACTS): {@code approvalMode},
 * {@code originalLessonId}, {@code swapLessonId}, {@code swapFromPair}, {@code printedReason}
 * (what the order prints), {@code responseComment}, {@code remindedAt}, {@code createdBy},
 * {@code createdAt}, {@code version} (send it back in PUT for optimistic locking) and
 * {@code supersededBy}: the published change that later decided about the lesson this applied
 * change created (a correction cancelled the substitute's pair, gave it to someone else or put a block over it),
 * else {@code null}. Round 7: {@code teacherAnswer}, the assigned teacher's answer in the current round
 * ({@code CONFIRM} = «Підтверджую» / «Добре», {@code DECLINE} = «Не можу», {@code null} = no answer yet);
 * with {@code approvalMode} NOTIFY and status APPLIED, {@code DECLINE} is an objection that needs a
 * correction of the published order. {@code secondSubgroup}: a whole-group lesson split into subgroups
 * (ЕУ → Ін.мова): {@code new} is subgroup 1's side and this subgroup 2's; {@code null} for other changes.
 * {@code joinLessonId} / {@code joinedOriginal}: the reverse, a subgroup's pair joined with the other subgroup's pair
 * into one whole-group pair of another discipline (Ін.мова «Крисак Л./Харченко О.» → ТМС): the other subgroup's
 * lesson (also in {@code swapLessonId}) and its discipline, teacher and room; {@code subgroup} is then 0 and
 * {@code original} is the chosen subgroup's lesson. Both {@code null} for other changes.
 * {@code assignedTeacherAbsent}: the change is open (not published yet) and a teacher it assigns (either one of a
 * split) has an active absence at one of its pairs; confirming and publishing it are refused when he is a substitute
 * (409 UNAVAILABLE). No absence lists a change without an original lesson (ADDITIONAL, BLOCK), so there this is the only
 * sign. Always {@code false} once the change is applied, declined or cancelled.
 * {@code currentRoom}: the room the lesson of this applied change has after the published room changes that followed it
 * ({@code new.room} stays the room of the decision itself: the journal and the order print it); {@code null} when no
 * room change followed, and for a change that created several lessons (a split, a block, several additional pairs)
 * unless all of them went to the same room.
 */
public record ChangeDto(
        UUID id,
        ChangeKind kind,
        ChangeStatus status,
        LocalDate date,
        int pairFrom,
        int pairTo,
        GroupRef group,
        int subgroup,
        Parties original,
        @JsonProperty("new") Parties replacement,
        ReasonCode reasonCode,
        String reasonText,
        UUID absenceId,
        Instant confirmDeadline,
        Instant respondedAt,
        UUID orderId,
        List<HistoryEntry> history,
        ApprovalMode approvalMode,
        UUID originalLessonId,
        UUID swapLessonId,
        Integer swapFromPair,
        String printedReason,
        String responseComment,
        Instant remindedAt,
        String createdBy,
        Instant createdAt,
        long version,
        Successor supersededBy,
        ConfirmationDecision teacherAnswer,
        Parties secondSubgroup,
        UUID joinLessonId,
        Parties joinedOriginal,
        boolean assignedTeacherAbsent,
        RoomRef currentRoom) {

    public record Parties(DisciplineRef discipline, TeacherRef teacher, RoomRef room) {
    }

    public record HistoryEntry(Instant at, String actor, ChangeStatus from, ChangeStatus to, String comment) {
    }

    /** A later applied change about this change's lesson and the order that published it. */
    public record Successor(UUID changeId, ChangeKind kind, UUID orderId) {
    }
}
