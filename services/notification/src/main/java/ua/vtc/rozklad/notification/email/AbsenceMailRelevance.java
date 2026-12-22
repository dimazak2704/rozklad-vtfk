package ua.vtc.rozklad.notification.email;

import java.util.List;
import java.util.Optional;
import org.springframework.stereotype.Component;

/**
 * The last check of the dispatchers' letters about absences. They have no settle delay, but the limit per address or
 * a mail outage can hold one for hours. An absence withdrawn meanwhile needs no substitutions, so its letter is not
 * sent; and a person whom that letter never reached is not told that the absence is over either.
 */
@Component
class AbsenceMailRelevance implements EmailRelevance {

    static final String WITHDRAWN = "Неактуальне: відсутність уже скасовано.";
    static final String NOT_TOLD = "Неактуальне: лист про цю відсутність не надходив.";

    private final EmailNoticeRepository notices;
    private final EmailMessageRepository messages;

    AbsenceMailRelevance(EmailNoticeRepository notices, EmailMessageRepository messages) {
        this.notices = notices;
        this.messages = messages;
    }

    @Override
    public Optional<String> obsoleteReason(EmailMessage message) {
        if (message.getCorrelationId() == null) {
            return Optional.empty();
        }
        return switch (message.getKind()) {
            case ABSENCE_REPORTED -> notices.existsByCorrelationIdAndKind(message.getCorrelationId(),
                    EmailKind.ABSENCE_CANCELLED) ? Optional.of(WITHDRAWN) : Optional.empty();
            case ABSENCE_CANCELLED -> neverReached(message) ? Optional.of(NOT_TOLD) : Optional.empty();
            default -> Optional.empty();
        };
    }

    /** Nobody wrote to a person who has the first kind switched off: the cancellation is then a letter of its own. */
    private boolean neverReached(EmailMessage message) {
        List<EmailMessage> reported = messages.findByCorrelationIdAndAccountIdAndKind(message.getCorrelationId(),
                message.getAccountId(), EmailKind.ABSENCE_REPORTED);
        return !reported.isEmpty()
                && reported.stream().noneMatch(letter -> letter.getStatus() == EmailMessageStatus.SENT);
    }
}
