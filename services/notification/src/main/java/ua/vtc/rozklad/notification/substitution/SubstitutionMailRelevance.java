package ua.vtc.rozklad.notification.substitution;

import java.util.Optional;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;
import ua.vtc.rozklad.contracts.ChangeStatus;
import ua.vtc.rozklad.notification.email.EmailKind;
import ua.vtc.rozklad.notification.email.EmailMessage;
import ua.vtc.rozklad.notification.email.EmailRelevance;

/**
 * The last check of a substitution letter, against the local copy of the change (like
 * {@link SubstitutionDeliveries#obsoleteReason} for Telegram): a notice, request or reminder is not sent once the
 * change went to another teacher or no longer waits for this teacher's answer (he answered in Telegram during the
 * settle delay, it was cancelled); a changed letter is not sent once the change is no longer in force. A
 * cancellation always goes (it only follows a letter that reached the teacher). The dispatchers' letters wait for the
 * limit per address: a refusal is not sent once the change was asked again, given to another teacher or cancelled, and
 * «no answer» not once the answer is there.
 */
@Component
class SubstitutionMailRelevance implements EmailRelevance {

    static final String SETTLED = "Неактуальне: диспетчер уже вирішив цю пару.";
    static final String ANSWERED = "Неактуальне: запит уже не чекає відповіді.";

    private final SubstitutionRequestRepository requests;

    SubstitutionMailRelevance(SubstitutionRequestRepository requests) {
        this.requests = requests;
    }

    @Override
    @Transactional(readOnly = true)
    public Optional<String> obsoleteReason(EmailMessage message) {
        boolean waitsForDispatcher = message.getKind() == EmailKind.SUBSTITUTION_DECLINED
                || message.getKind() == EmailKind.REQUEST_OVERDUE;
        if (!(message.getKind().followsChange() || waitsForDispatcher) || message.getCorrelationId() == null) {
            return Optional.empty();
        }
        Optional<SubstitutionRequest> found = requests.findById(message.getCorrelationId());
        if (found.isEmpty()) {
            return Optional.empty();
        }
        SubstitutionRequest request = found.get();
        boolean reassigned = message.getTeacherId() != null && !message.getTeacherId().equals(request.getTeacherId());
        return switch (message.getKind()) {
            case SUBSTITUTION_NOTICE, SUBSTITUTION_REQUEST, SUBSTITUTION_REMINDER -> reassigned
                    ? Optional.of(SubstitutionDeliveries.REASSIGNED)
                    : request.isAwaitingAnswer() ? Optional.empty() : Optional.of(SubstitutionDeliveries.NOT_AWAITING);
            case SUBSTITUTION_CHANGED -> reassigned
                    ? Optional.of(SubstitutionDeliveries.REASSIGNED)
                    : inForce(request) ? Optional.empty() : Optional.of(SubstitutionDeliveries.NOT_IN_FORCE);
            case SUBSTITUTION_DECLINED -> request.getStatus() == ChangeStatus.DECLINED ? Optional.empty()
                    : Optional.of(SETTLED);
            case REQUEST_OVERDUE -> request.isPending() ? Optional.empty() : Optional.of(ANSWERED);
            default -> Optional.empty();
        };
    }

    /** Pending, confirmed or published: a declined or cancelled change needs no news about its room. */
    private static boolean inForce(SubstitutionRequest request) {
        return request.getStatus() == ChangeStatus.PENDING_CONFIRMATION || request.getStatus() == ChangeStatus.CONFIRMED
                || request.getStatus() == ChangeStatus.APPLIED;
    }
}
