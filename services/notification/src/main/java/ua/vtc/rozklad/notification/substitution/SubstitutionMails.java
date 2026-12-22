package ua.vtc.rozklad.notification.substitution;

import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import java.util.stream.Collectors;
import org.springframework.stereotype.Component;
import ua.vtc.rozklad.notification.email.EmailKind;
import ua.vtc.rozklad.notification.email.EmailNotices;
import ua.vtc.rozklad.notification.email.MailModels.AdminSubstitutionMail;
import ua.vtc.rozklad.notification.email.MailModels.SubstitutionMail;
import ua.vtc.rozklad.notification.email.MailModels.UnreachableMail;
import ua.vtc.rozklad.notification.email.MailModels.UnreachableTeacher;
import ua.vtc.rozklad.notification.email.MailReach.Obstacle;
import ua.vtc.rozklad.notification.text.Pairs;

/**
 * E-mail intents of the substitution flow: the same moments as the Telegram messages, independent of whether
 * the teacher has Telegram. Only intents are written (in the caller's transaction); who gets a letter is decided
 * later by the e-mail worker.
 */
@Component
class SubstitutionMails {

    private final EmailNotices notices;

    SubstitutionMails(EmailNotices notices) {
        this.notices = notices;
    }

    /**
     * A letter to {@code teacherId} about {@code request} as it reads now. {@code known}: he knew of the change before
     * this event without any letter ({@link SubstitutionRequest#isKnownToTeacher}).
     */
    void toTeacher(EmailKind kind, SubstitutionRequest request, UUID teacherId, String whatChanged,
                   boolean reassigned, boolean known, UUID eventId, String dedupKey) {
        if (!notices.enabled()) {
            return;
        }
        notices.toTeacher(kind, teacherId, model(request, whatChanged, reassigned, known),
                request.getChangeId(), request.getLessonDate(), request.getEndsAt(), eventId, dedupKey);
    }

    /**
     * The first letter about {@code request} was never written (the teacher had no address then): one more, as the
     * request reads now. Nothing when he has a letter or one is on its way. The key names the lost intent, so it is
     * replaced once.
     */
    boolean firstLetterAgain(EmailKind kind, SubstitutionRequest request) {
        Optional<UUID> lost = notices.firstLetterNotWritten(request.getChangeId(), request.getTeacherId());
        lost.ifPresent(intent -> toTeacher(kind, request, request.getTeacherId(), null, false, false, null,
                "late:" + intent + ":mail"));
        return lost.isPresent();
    }

    /** A refusal, an objection or an unanswered request for the dispatchers; {@code request} may be null. */
    void toAdmins(EmailKind kind, String teacherName, UUID changeId, SubstitutionRequest request, LocalDate date,
                  Integer pair, Integer lastPair, String groupCode, Instant deadline, UUID eventId,
                  String dedupKey) {
        if (!notices.enabled()) {
            return;
        }
        AdminSubstitutionMail model = request != null
                ? new AdminSubstitutionMail(changeId, teacherName, request.getLessonDate(), request.getPair(),
                request.getGroupCode(), request.getDisciplineName(), deadline, request.getLastPair(),
                kind(request))
                : new AdminSubstitutionMail(changeId, teacherName, date, pair, groupCode, null, deadline, lastPair,
                null);
        notices.toAdmins(kind, model, changeId, eventId, dedupKey);
    }

    /** One warning per teacher and date about requests that never reached him in Telegram. */
    void teacherUnreachable(UUID teacherId, String teacherName, LocalDate date, boolean notice,
                            List<SubstitutionRequest> requests, String dedupKey) {
        if (!notices.enabled()) {
            return;
        }
        List<String> lessons = requests.stream().map(SubstitutionMails::lesson).toList();
        notices.toAdmins(EmailKind.TEACHER_UNREACHABLE, new UnreachableMail(teacherId, teacherName, date, notice,
                lessons, null, List.of(), kindOfOne(requests)), null, null, dedupKey);
    }

    /** A teacher whom no letter reaches, with the changes of one date that wait for them. */
    record Unreached(UUID teacherId, String name, Obstacle obstacle, List<SubstitutionRequest> requests) {

        private List<String> lessons() {
            return requests.stream().map(SubstitutionMails::lesson).toList();
        }
    }

    /**
     * Without the bot: one warning about the teachers whom no letter reaches, for one lesson date. The key names the
     * changes, so the same teacher's later change of that date is reported too, and a change that came back to the
     * same teacher is not reported twice.
     */
    void teachersNoEmail(LocalDate date, boolean notice, List<Unreached> teachers) {
        String changes = teachers.stream()
                .flatMap(teacher -> teacher.requests().stream()
                        .map(request -> request.getChangeId() + "@" + teacher.teacherId()))
                .sorted().collect(Collectors.joining(","));
        UUID key = UUID.nameUUIDFromBytes(changes.getBytes(StandardCharsets.UTF_8));
        teachersNoEmail(date, notice, teachers, "no-email:" + date + (notice ? ":notice:" : ":") + key + ":mail");
    }

    /** Without the bot: the letter about {@code request} finally failed; one warning per change and teacher. */
    void teacherUndelivered(SubstitutionRequest request, String teacherName) {
        teachersNoEmail(request.getLessonDate(), request.isNotice() || request.isConfirmedRequest(),
                List.of(new Unreached(request.getTeacherId(), teacherName, Obstacle.UNDELIVERED, List.of(request))),
                "undelivered:" + request.getChangeId() + ":" + request.getTeacherId() + ":mail");
    }

    private void teachersNoEmail(LocalDate date, boolean notice, List<Unreached> teachers, String dedupKey) {
        if (!notices.enabled()) {
            return;
        }
        Unreached only = teachers.size() == 1 ? teachers.getFirst() : null;
        UnreachableMail model = only != null
                ? new UnreachableMail(only.teacherId(), only.name(), date, notice, only.lessons(),
                only.obstacle().text(), List.of(), kindOfOne(only.requests()))
                : UnreachableMail.ofSeveral(date, notice, teachers.stream()
                .map(teacher -> new UnreachableTeacher(teacher.name(), teacher.obstacle().text(), teacher.lessons()))
                .toList());
        notices.toAdmins(EmailKind.TEACHER_NO_EMAIL, model, null, null, dedupKey);
    }

    /** One change is called by its kind, as in Telegram; several of them together are «заміна». */
    private static String kindOfOne(List<SubstitutionRequest> requests) {
        return requests.size() == 1 ? kind(requests.getFirst()) : null;
    }

    private static String kind(SubstitutionRequest request) {
        return request.getChangeKind() == null ? null : request.getChangeKind().name();
    }

    static SubstitutionMail model(SubstitutionRequest request, String whatChanged, boolean reassigned,
                                  boolean known) {
        return new SubstitutionMail(request.getChangeId(), request.getMode().name(), request.getLessonDate(),
                request.getPair(), request.getStartsAt(), request.getEndsAt(), request.getGroupCode(),
                request.getSubgroup(), request.getDisciplineName(),
                kind(request),
                request.getOriginalDisciplineName(), request.getOriginalTeacherName(), request.getReasonCode(),
                request.getRoomName(), request.getDeadline(), whatChanged, request.isConfirmedRequest(), reassigned,
                request.getLastPair(), known);
    }

    /** «2 пара · 4КІ1 · Дисципліна». */
    private static String lesson(SubstitutionRequest request) {
        StringBuilder text = new StringBuilder(Pairs.title(request.getPair(), request.getLastPair()));
        if (request.getGroupCode() != null) {
            text.append(" · ").append(request.getGroupCode());
        }
        if (request.getDisciplineName() != null && !request.getDisciplineName().isBlank()) {
            text.append(" · ").append(request.getDisciplineName());
        }
        return text.toString();
    }
}
