package ua.vtc.rozklad.notification.substitution;

import java.time.Clock;
import java.util.EnumSet;
import java.util.Optional;
import java.util.Set;
import org.springframework.stereotype.Component;
import ua.vtc.rozklad.notification.email.EmailKind;
import ua.vtc.rozklad.notification.email.EmailKinds;
import ua.vtc.rozklad.notification.email.EmailMessage;
import ua.vtc.rozklad.notification.email.EmailUndelivered;

/**
 * Without the bot a letter is the only way a teacher hears of a substitution, so when the letter finally fails the
 * dispatchers get the «викладач не отримає листа» warning ({@code TEACHER_NO_EMAIL}), once per change and teacher and
 * only while the change still concerns him. A failed reminder counts only when the request itself never reached him:
 * otherwise he knows of the change, and the dispatchers hear of the missing answer anyway. With the bot on the teacher has the message in Telegram, or the dispatchers
 * were told that he has none.
 */
@Component
class SubstitutionMailUndelivered implements EmailUndelivered {

    private static final Set<EmailKind> REPORTED = EnumSet.of(EmailKind.SUBSTITUTION_NOTICE,
            EmailKind.SUBSTITUTION_REQUEST, EmailKind.SUBSTITUTION_CHANGED, EmailKind.SUBSTITUTION_REMINDER);

    private final SubstitutionRequestRepository requests;
    private final SubstitutionMailRelevance relevance;
    private final SubstitutionMails mails;
    private final TeacherNames names;
    private final EmailKinds kinds;
    private final Clock clock;

    SubstitutionMailUndelivered(SubstitutionRequestRepository requests, SubstitutionMailRelevance relevance,
                                SubstitutionMails mails, TeacherNames names, EmailKinds kinds, Clock clock) {
        this.requests = requests;
        this.relevance = relevance;
        this.mails = mails;
        this.names = names;
        this.kinds = kinds;
        this.clock = clock;
    }

    @Override
    public void onUndelivered(EmailMessage message, boolean reached) {
        if (kinds.telegram() || !REPORTED.contains(message.getKind()) || message.getCorrelationId() == null
                || message.getKind() == EmailKind.SUBSTITUTION_REMINDER && reached
                || relevance.obsoleteReason(message).isPresent()) {
            return;
        }
        Optional<SubstitutionRequest> found = requests.findById(message.getCorrelationId())
                .filter(request -> !LessonTime.isOver(clock, request.getLessonDate(), request.getEndsAt()));
        // the name may be an HTTP call to core: no transaction is open here
        found.ifPresent(request -> mails.teacherUndelivered(request, names.of(request.getTeacherId())));
    }
}
