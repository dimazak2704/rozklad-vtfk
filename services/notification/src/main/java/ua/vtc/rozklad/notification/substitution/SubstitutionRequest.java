package ua.vtc.rozklad.notification.substitution;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.Id;
import jakarta.persistence.PostLoad;
import jakarta.persistence.PostPersist;
import jakarta.persistence.Table;
import jakarta.persistence.Transient;
import jakarta.persistence.Version;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalTime;
import java.util.UUID;
import org.springframework.data.domain.Persistable;
import ua.vtc.rozklad.contracts.ChangeKind;
import ua.vtc.rozklad.contracts.ChangeStatus;
import ua.vtc.rozklad.contracts.ConfirmationDecision;
import ua.vtc.rozklad.contracts.SubstitutionRequestMode;
import ua.vtc.rozklad.contracts.events.SubstitutionConfirmationRequested;
import ua.vtc.rozklad.contracts.events.SubstitutionDetailsChanged;
import ua.vtc.rozklad.contracts.events.SubstitutionStatusChanged;

/**
 * A substitution the bot sent to a teacher (keyed by core's change id): a request to confirm (CONFIRM,
 * starts PENDING_CONFIRMATION) or a notice about an assigned change (NOTIFY, starts CONFIRMED and waits for
 * «Добре» / «Не можу» in {@code teacherAnswer}).
 */
@Entity
@Table(name = "substitution_request")
public class SubstitutionRequest implements Persistable<UUID> {

    /** Pairs are numbered from 1. */
    private static final int UNKNOWN_PAIR = 0;

    @Id
    @Column(name = "change_id", nullable = false, updatable = false)
    private UUID changeId;

    @Column(name = "teacher_id", nullable = false)
    private UUID teacherId;

    @Column(name = "lesson_date", nullable = false)
    private LocalDate lessonDate;

    @Column(name = "pair", nullable = false)
    private int pair;

    /** The last pair of a change over several pairs in a row; null = one pair. */
    @Column(name = "pair_to")
    private Integer pairTo;

    @Column(name = "starts_at")
    private LocalTime startsAt;

    @Column(name = "ends_at")
    private LocalTime endsAt;

    @Column(name = "group_code", length = 20)
    private String groupCode;

    @Column(name = "subgroup", nullable = false)
    private int subgroup;

    @Column(name = "discipline_name", length = 300)
    private String disciplineName;

    @Column(name = "original_teacher_name", length = 200)
    private String originalTeacherName;

    @Column(name = "room_name", length = 100)
    private String roomName;

    @Column(name = "deadline")
    private Instant deadline;

    @Enumerated(EnumType.STRING)
    @Column(name = "mode", nullable = false, length = 16)
    private SubstitutionRequestMode mode = SubstitutionRequestMode.CONFIRM;

    /** NOTIFY: the teacher's answer to the notice ({@code null} until he answers). */
    @Enumerated(EnumType.STRING)
    @Column(name = "teacher_answer", length = 16)
    private ConfirmationDecision teacherAnswer;

    @Enumerated(EnumType.STRING)
    @Column(name = "change_kind", length = 24)
    private ChangeKind changeKind;

    @Column(name = "original_discipline_name", length = 300)
    private String originalDisciplineName;

    @Column(name = "reason_code", length = 16)
    private String reasonCode;

    @Enumerated(EnumType.STRING)
    @Column(name = "status", nullable = false, length = 30)
    private ChangeStatus status;

    @Column(name = "reminded_at")
    private Instant remindedAt;

    /** The request could not be sent: the teacher had no Telegram (null once it was sent). */
    @Column(name = "no_telegram_at")
    private Instant noTelegramAt;

    /** Admins were told (or deliberately not told) about the missing Telegram. */
    @Column(name = "admin_warned_at")
    private Instant adminWarnedAt;

    @Column(name = "created_at", nullable = false, updatable = false)
    private Instant createdAt;

    @Column(name = "updated_at", nullable = false)
    private Instant updatedAt;

    @Version
    @Column(name = "version", nullable = false)
    private long version;

    @Transient
    private boolean persisted;

    protected SubstitutionRequest() {
    }

    static SubstitutionRequest from(SubstitutionConfirmationRequested event, Instant now) {
        SubstitutionRequest request = new SubstitutionRequest();
        request.changeId = event.changeId();
        request.createdAt = now;
        request.refresh(event, now);
        return request;
    }

    /**
     * core cancelled a change this service has not heard of: its request may still be on the way (an event whose
     * delivery failed is re-sent later). The final copy keeps that late request from asking for a cancelled change.
     */
    static SubstitutionRequest cancelledUnannounced(SubstitutionStatusChanged event, Instant now) {
        SubstitutionRequest request = new SubstitutionRequest();
        request.changeId = event.changeId();
        request.teacherId = event.teacherId();
        request.lessonDate = event.date();
        request.pair = UNKNOWN_PAIR;
        request.groupCode = event.groupCode();
        request.status = ChangeStatus.CANCELLED;
        request.createdAt = now;
        request.updatedAt = now;
        return request;
    }

    /** Only the cancellation is known ({@link #cancelledUnannounced}): there is no lesson to name in a text. */
    boolean isUnannounced() {
        return pair == UNKNOWN_PAIR;
    }

    /** A new request for the same change (re-sent or reassigned): take the latest details. */
    void refresh(SubstitutionConfirmationRequested event, Instant now) {
        boolean sameTeacher = event.teacherId().equals(teacherId);
        if (!sameTeacher) {
            // інший викладач — попередження про Telegram стосувалося попереднього
            this.noTelegramAt = null;
            this.adminWarnedAt = null;
        } else if (mode != null && mode != event.effectiveMode()) {
            // той самий викладач, але інший вид (запит ↔ повідомлення): інший лист, перевіряємо, чи дійде він
            this.adminWarnedAt = null;
        }
        // той самий викладач і той самий строк — той самий раунд: нагадування core не скидає позначку нагадування
        boolean sameRound = sameTeacher && deadline != null && deadline.equals(event.deadline());
        this.teacherId = event.teacherId();
        this.lessonDate = event.date();
        takePairs(event.pair(), event.lastPair());
        this.startsAt = event.startsAt();
        this.endsAt = event.endsAt();
        this.groupCode = event.groupCode();
        this.subgroup = event.subgroup();
        this.disciplineName = event.disciplineName();
        this.originalTeacherName = event.originalTeacherName();
        this.roomName = event.roomName();
        this.deadline = event.deadline();
        this.mode = event.effectiveMode();
        this.changeKind = event.kind();
        this.originalDisciplineName = event.originalDisciplineName();
        this.reasonCode = event.reasonCode();
        // повідомлення NOTIFY — про вже підтверджену заміну; прохання CONFIRM чекає відповіді
        this.status = mode == SubstitutionRequestMode.NOTIFY ? ChangeStatus.CONFIRMED : ChangeStatus.PENDING_CONFIRMATION;
        this.teacherAnswer = null;
        if (!sameRound) {
            this.remindedAt = null;
        }
        this.updatedAt = now;
    }

    /**
     * NOTIFY: the teacher's answer as core recorded it, with the status it left.
     *
     * @return true when the answer or the status really changed
     */
    boolean recordAnswer(ConfirmationDecision answer, ChangeStatus newStatus, Instant now) {
        // «Добре» given before the order still counts once the order is out (the event came after APPLIED)
        ChangeStatus next = status == ChangeStatus.APPLIED && newStatus == ChangeStatus.CONFIRMED ? status : newStatus;
        if (answer == teacherAnswer && next == status || next != status && !canMoveTo(next)) {
            return false;
        }
        this.teacherAnswer = answer;
        this.status = next;
        this.updatedAt = now;
        return true;
    }

    /** @return true when the status really changed (a step back of a late event changes nothing) */
    boolean changeStatus(ChangeStatus newStatus, Instant now) {
        if (status == newStatus || !canMoveTo(newStatus)) {
            return false;
        }
        this.status = newStatus;
        this.updatedAt = now;
        return true;
    }

    /**
     * Whether core can have moved the change from the local status to {@code next} (DOMAIN §7). core delivers its
     * events out of order (a failed publication is re-sent a minute later), so an event that would step back is an
     * older one and changes nothing: APPLIED and CANCELLED are final; a CONFIRMED change only gets published or
     * cancelled, and only a notice's teacher can still decline it; a declined notice is only cancelled (asking
     * again comes as a CONFIRM request, {@link #refresh}). A declined request takes anything: core asked again and
     * that request is still on its way.
     */
    boolean canMoveTo(ChangeStatus next) {
        return switch (status) {
            case APPLIED, CANCELLED -> false;
            case CONFIRMED -> next == ChangeStatus.APPLIED || next == ChangeStatus.CANCELLED
                    || next == ChangeStatus.DECLINED && isNotice();
            case DECLINED -> !isNotice() || next == ChangeStatus.CANCELLED;
            case DRAFT, PENDING_CONFIRMATION -> true;
        };
    }

    /** core never leaves APPLIED or CANCELLED: no later event reopens the request. */
    boolean isFinal() {
        return status == ChangeStatus.APPLIED || status == ChangeStatus.CANCELLED;
    }

    private void takePairs(int first, int last) {
        this.pair = first;
        this.pairTo = last > first ? last : null;
    }

    void markReminded(Instant now) {
        this.remindedAt = now;
        this.updatedAt = now;
    }

    /** The request was not sent because the teacher has no Telegram; the first moment counts. */
    void markNoTelegram(Instant now) {
        if (noTelegramAt == null) {
            this.noTelegramAt = now;
            this.updatedAt = now;
        }
    }

    /** The request reached the teacher's chat after all (he connected Telegram in the meantime). */
    void markSent(Instant now) {
        if (noTelegramAt != null) {
            this.noTelegramAt = null;
            this.updatedAt = now;
        }
    }

    void markAdminWarned(Instant now) {
        this.adminWarnedAt = now;
        this.updatedAt = now;
    }

    /**
     * The details changed while the request keeps its status, mode, deadline and answer (an info-only update of a
     * request already confirmed).
     */
    void takeDetails(Details details, Instant now) {
        this.lessonDate = details.lessonDate();
        takePairs(details.pair(), details.lastPair());
        this.startsAt = details.startsAt();
        this.endsAt = details.endsAt();
        this.groupCode = details.groupCode();
        this.subgroup = details.subgroup();
        this.disciplineName = details.disciplineName();
        this.changeKind = details.changeKind();
        this.originalDisciplineName = details.originalDisciplineName();
        this.originalTeacherName = details.originalTeacherName();
        this.reasonCode = details.reasonCode();
        this.roomName = details.roomName();
        this.updatedAt = now;
    }

    /**
     * CONFIRM: the request was confirmed (by the teacher or by the dispatcher for him) and may be in a published
     * order. core never asks again from here, so nothing about it is a question any more.
     */
    public boolean isConfirmedRequest() {
        return !isNotice() && (status == ChangeStatus.CONFIRMED || status == ChangeStatus.APPLIED);
    }

    /**
     * The change was answered with the notice in force, or its request confirmed: the teacher knows of it even if no
     * letter or message about it reached him. A refusal does not count: it ends the change for him.
     */
    boolean isKnownToTeacher() {
        return isNoticeInForce() ? teacherAnswer != null : isConfirmedRequest();
    }

    /**
     * The teacher expects to lead this lesson: a notice in force he has not refused, or a confirmed request. When such
     * a change is taken from him he has to hear it; a pending or refused one asks nothing of him any more.
     */
    boolean isCountedOnByTeacher() {
        return isNoticeInForce() ? teacherAnswer != ConfirmationDecision.DECLINE : isConfirmedRequest();
    }

    /** The teacher answered «Не можу»: he does not lead the lesson, so its cancellation is no news to him. */
    boolean isRefusedByTeacher() {
        return status == ChangeStatus.DECLINED || teacherAnswer == ConfirmationDecision.DECLINE;
    }

    /** NOTIFY: the change is in force (confirmed or in a published order), whatever the teacher answered. */
    boolean isNoticeInForce() {
        return isNotice() && (status == ChangeStatus.CONFIRMED || status == ChangeStatus.APPLIED);
    }

    /** What the teacher reads about the substitution in the message body. */
    public Details details() {
        return new Details(lessonDate, pair, getLastPair(), startsAt, endsAt, groupCode, subgroup, disciplineName,
                changeKind, originalDisciplineName, originalTeacherName, reasonCode, roomName);
    }

    public boolean isWithoutTelegram() {
        return noTelegramAt != null;
    }

    public boolean isPending() {
        return status == ChangeStatus.PENDING_CONFIRMATION;
    }

    /** NOTIFY: a notice about an assigned change rather than a request to confirm. */
    public boolean isNotice() {
        return mode == SubstitutionRequestMode.NOTIFY;
    }

    /** The teacher can still answer: a pending request, or a notice of a change in force without an answer. */
    public boolean isAwaitingAnswer() {
        if (!isNotice()) {
            return isPending();
        }
        return teacherAnswer == null && (status == ChangeStatus.CONFIRMED || status == ChangeStatus.APPLIED);
    }

    public SubstitutionRequestMode getMode() {
        return mode;
    }

    public ConfirmationDecision getTeacherAnswer() {
        return teacherAnswer;
    }

    public ChangeKind getChangeKind() {
        return changeKind;
    }

    public String getOriginalDisciplineName() {
        return originalDisciplineName;
    }

    public String getReasonCode() {
        return reasonCode;
    }

    @Override
    public UUID getId() {
        return changeId;
    }

    @Override
    public boolean isNew() {
        return !persisted;
    }

    @PostLoad
    @PostPersist
    void markPersisted() {
        this.persisted = true;
    }

    public UUID getChangeId() {
        return changeId;
    }

    public UUID getTeacherId() {
        return teacherId;
    }

    public LocalDate getLessonDate() {
        return lessonDate;
    }

    public int getPair() {
        return pair;
    }

    /** The last pair of the change; {@link #getPair()} when it is one pair. */
    public int getLastPair() {
        return pairTo == null ? pair : pairTo;
    }

    public LocalTime getStartsAt() {
        return startsAt;
    }

    public LocalTime getEndsAt() {
        return endsAt;
    }

    public String getGroupCode() {
        return groupCode;
    }

    public int getSubgroup() {
        return subgroup;
    }

    public String getDisciplineName() {
        return disciplineName;
    }

    public String getOriginalTeacherName() {
        return originalTeacherName;
    }

    public String getRoomName() {
        return roomName;
    }

    public Instant getDeadline() {
        return deadline;
    }

    Instant getUpdatedAt() {
        return updatedAt;
    }

    public ChangeStatus getStatus() {
        return status;
    }

    /**
     * The details of a request or notice the teacher sees ({@link SubstitutionTexts#details}): a snapshot that
     * outlives {@link #refresh}, so a re-sent request can say what changed.
     */
    public record Details(LocalDate lessonDate, int pair, int lastPair, LocalTime startsAt, LocalTime endsAt,
                          String groupCode, int subgroup, String disciplineName, ChangeKind changeKind,
                          String originalDisciplineName, String originalTeacherName, String reasonCode,
                          String roomName) {

        public static Details of(SubstitutionConfirmationRequested event) {
            return new Details(event.date(), event.pair(), event.lastPair(), event.startsAt(), event.endsAt(),
                    event.groupCode(), event.subgroup(), event.disciplineName(), event.kind(),
                    event.originalDisciplineName(), event.originalTeacherName(), event.reasonCode(), event.roomName());
        }

        public static Details of(SubstitutionDetailsChanged event) {
            return new Details(event.date(), event.pair(), event.lastPair(), event.startsAt(), event.endsAt(),
                    event.groupCode(), event.subgroup(), event.disciplineName(), event.kind(),
                    event.originalDisciplineName(), event.originalTeacherName(), event.reasonCode(), event.roomName());
        }
    }
}
