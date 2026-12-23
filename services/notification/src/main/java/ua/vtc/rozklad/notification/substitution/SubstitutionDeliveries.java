package ua.vtc.rozklad.notification.substitution;

import jakarta.persistence.EntityManager;
import java.time.Clock;
import java.time.LocalDate;
import java.util.Collection;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.stream.Collectors;
import org.springframework.context.event.EventListener;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import ua.vtc.rozklad.notification.binding.ChatBinding;
import ua.vtc.rozklad.notification.binding.ChatBindings;
import ua.vtc.rozklad.notification.delivery.DeliveryLessons;
import ua.vtc.rozklad.notification.delivery.DeliveryPurpose;
import ua.vtc.rozklad.notification.delivery.OutboundDraft;
import ua.vtc.rozklad.notification.delivery.OutboundKind;
import ua.vtc.rozklad.notification.delivery.OutboundMessage;
import ua.vtc.rozklad.notification.delivery.OutboundMessageSent;
import ua.vtc.rozklad.notification.delivery.OutboundRelevance;
import ua.vtc.rozklad.notification.delivery.Outbox;
import ua.vtc.rozklad.notification.delivery.Recipient;
import ua.vtc.rozklad.notification.telegram.ReplyMarkup.InlineKeyboard;

/**
 * A substitution message on its way through the outbound queue. A request, notice or reminder can wait there
 * (rate limits, Telegram retries) while the change moves on: the worker asks {@link #obsoleteReason(OutboundMessage)}
 * right before sending, and a message Telegram accepted in that window is corrected at once by
 * {@link #onSent(OutboundMessageSent)}, which also remembers the message so later states can edit it.
 */
@Component
public class SubstitutionDeliveries implements OutboundRelevance, DeliveryLessons {

    static final String REASSIGNED = "Неактуальне: заміну передано іншому викладачу.";
    static final String NOT_AWAITING = "Неактуальне: заміна вже не чекає відповіді.";
    static final String LESSON_OVER = "Неактуальне: пара вже минула.";
    static final String NOT_IN_FORCE = "Неактуальне: заміна вже не в силі.";

    private final SubstitutionRequestRepository requests;
    private final SubstitutionMessageRepository messages;
    private final ChatBindings bindings;
    private final Outbox outbox;
    private final EntityManager entities;
    private final Clock clock;

    SubstitutionDeliveries(SubstitutionRequestRepository requests, SubstitutionMessageRepository messages,
                           ChatBindings bindings, Outbox outbox, EntityManager entities, Clock clock) {
        this.requests = requests;
        this.messages = messages;
        this.bindings = bindings;
        this.outbox = outbox;
        this.entities = entities;
        this.clock = clock;
    }

    /**
     * Remembers ids of sent request messages and info-only updates so they can be edited later. A message
     * Telegram accepted after the change moved on (the worker had checked it just before) is corrected at once:
     * another teacher's message is retired, a cancelled or answered one shows the current state. The row lock
     * orders this with the event handlers, so either they see the message or this sees their state.
     */
    @EventListener
    @Transactional(propagation = Propagation.MANDATORY)
    public void onSent(OutboundMessageSent sent) {
        // edits carry no new message id; a new SUBSTITUTION_STATUS message is the info-only update
        boolean infoUpdate = sent.purpose() == DeliveryPurpose.SUBSTITUTION_STATUS;
        if (!(sent.purpose().isSubstitutionRequest() || infoUpdate) || sent.correlationId() == null
                || sent.telegramMessageId() == null) {
            return;
        }
        Optional<SubstitutionRequest> request = requests.findForUpdate(sent.correlationId());
        if (request.isEmpty() || messages.existsByChatIdAndMessageId(sent.chatId(), sent.telegramMessageId())) {
            return;
        }
        SubstitutionRequest found = request.get();
        Optional<String> obsolete = infoUpdate ? infoObsoleteReason(found, sent.chatId())
                : obsoleteReason(found, sent.chatId());
        boolean addressee = !REASSIGNED.equals(obsolete.orElse(null));
        if (addressee) {
            messages.save(new SubstitutionMessage(sent.correlationId(), sent.chatId(), sent.telegramMessageId(),
                    clock.instant()));
        }
        if (obsolete.isEmpty()) {
            return;
        }
        String text = addressee ? SubstitutionTexts.current(found) : SubstitutionTexts.outdated(found);
        InlineKeyboard keyboard = addressee ? SubstitutionChats.keyboardOf(found) : null;
        bindings.teacherBinding(sent.chatId()).ifPresent(chat -> outbox.enqueue(
                OutboundDraft.edit(Recipient.of(chat), DeliveryPurpose.SUBSTITUTION_STATUS, sent.telegramMessageId(),
                                text, keyboard)
                        .correlatedWith(found.getChangeId())
                        .dedupBy("late:" + sent.outboundId())));
    }

    /**
     * A request, notice or reminder still queued whose change went to another teacher or stopped waiting; an
     * info-only update whose change went to another teacher or is no longer confirmed (cancelled); any of them, and
     * the news that the change was withdrawn, once the lesson is over (it waited out an outage of Telegram): there is
     * nothing left to answer or to know.
     */
    @Override
    @Transactional(readOnly = true)
    public Optional<String> obsoleteReason(OutboundMessage message) {
        if (message.getCorrelationId() == null) {
            return Optional.empty();
        }
        if (message.getPurpose().isSubstitutionRequest()) {
            return requests.findById(message.getCorrelationId())
                    .flatMap(request -> obsoleteReason(request, message.getChatId()).or(() -> lessonOver(request)));
        }
        if (message.getPurpose() == DeliveryPurpose.SUBSTITUTION_WITHDRAWN) {
            return requests.findById(message.getCorrelationId()).flatMap(this::lessonOver);
        }
        if (message.getPurpose() == DeliveryPurpose.SUBSTITUTION_STATUS && message.getKind() == OutboundKind.TEXT) {
            return requests.findById(message.getCorrelationId())
                    .flatMap(request -> infoObsoleteReason(request, message.getChatId())
                            .or(() -> lessonOver(request)));
        }
        return Optional.empty();
    }

    @Override
    @Transactional(readOnly = true)
    public Map<UUID, Lesson> byCorrelation(Collection<UUID> correlationIds) {
        return requests.findAllById(correlationIds).stream().collect(Collectors.toMap(SubstitutionRequest::getChangeId,
                request -> new Lesson(request.getLessonDate(), request.getPair(),
                        request.getLastPair() == request.getPair() ? null : request.getLastPair(),
                        request.getGroupCode())));
    }

    /**
     * The teacher has just linked this chat: what was asked before (while he had no Telegram, or in his previous
     * chat) and still waits for his answer is sent here too. Lessons that are over and requests this chat already has
     * ({@link #reached}) are left out.
     *
     * @return number of queued messages
     */
    @Transactional
    public int sendOpenRequests(ChatBinding teacherChat) {
        // the rows are locked by change id, like everywhere else, and only then sorted for the reader
        List<SubstitutionRequest> open = entities.createQuery("""
                        select r.changeId from SubstitutionRequest r
                        where r.teacherId = :teacher and r.lessonDate >= :today
                        order by r.changeId
                        """, UUID.class)
                .setParameter("teacher", teacherChat.getTeacherId())
                .setParameter("today", LocalDate.now(clock))
                .getResultList().stream()
                .map(requests::findForUpdate)
                .flatMap(Optional::stream)
                .filter(request -> request.isAwaitingAnswer()
                        && request.getTeacherId().equals(teacherChat.getTeacherId())
                        && lessonOver(request).isEmpty()
                        && !reached(request, teacherChat))
                .sorted(Comparator.comparing(SubstitutionRequest::getLessonDate)
                        .thenComparing(SubstitutionRequest::getPair))
                .toList();
        int queued = 0;
        for (SubstitutionRequest request : open) {
            request.markSent(clock.instant());
            OutboundDraft draft = request.isNotice()
                    ? OutboundDraft.text(Recipient.of(teacherChat), DeliveryPurpose.SUBSTITUTION_NOTICE,
                            SubstitutionTexts.notice(request))
                    .withKeyboard(SubstitutionTexts.noticeButtons(request.getChangeId()))
                    : OutboundDraft.text(Recipient.of(teacherChat), DeliveryPurpose.SUBSTITUTION_REQUEST,
                            SubstitutionTexts.request(request, false, clock.instant()))
                    .withKeyboard(SubstitutionTexts.buttons(request.getChangeId()));
            queued += outbox.enqueue(draft.correlatedWith(request.getChangeId())).size();
        }
        return queued;
    }

    /**
     * The chat is no longer the teacher's: its messages that still ask for an answer are forgotten, so a chat linked
     * again gets those requests anew instead of being taken for one that has them ({@link #reached}).
     *
     * @return Telegram ids of these messages: the bot takes their buttons off
     */
    @Transactional
    public List<Long> forgetOpenMessages(long chatId) {
        List<SubstitutionMessage> open = entities.createQuery("""
                        select m, r from SubstitutionMessage m join SubstitutionRequest r on r.changeId = m.changeId
                        where m.chatId = :chat and r.lessonDate >= :today
                        """, Object[].class)
                .setParameter("chat", chatId)
                .setParameter("today", LocalDate.now(clock))
                .getResultList().stream()
                .filter(row -> ((SubstitutionRequest) row[1]).isAwaitingAnswer())
                .map(row -> (SubstitutionMessage) row[0])
                .toList();
        messages.deleteAll(open);
        return open.stream().map(SubstitutionMessage::getMessageId).toList();
    }

    /**
     * The request as it is now is in this chat or on its way there. Not so when core asked again while the teacher had
     * no Telegram, or when his other chat got the last word: the message here may be answered or outdated.
     */
    private boolean reached(SubstitutionRequest request, ChatBinding teacherChat) {
        if (request.isWithoutTelegram()) {
            return false;
        }
        return outbox.isPending(request.getChangeId(), teacherChat.getId(), DeliveryPurpose::isSubstitutionRequest)
                || entities.createQuery("""
                        select m.chatId from SubstitutionMessage m where m.changeId = :change order by m.createdAt desc
                        """, Long.class)
                .setParameter("change", request.getChangeId())
                .setMaxResults(1)
                .getResultStream()
                .anyMatch(newest -> newest == teacherChat.getChatId());
    }

    private Optional<String> lessonOver(SubstitutionRequest request) {
        return LessonTime.isOver(clock, request.getLessonDate(), request.getEndsAt())
                ? Optional.of(LESSON_OVER) : Optional.empty();
    }

    private Optional<String> obsoleteReason(SubstitutionRequest request, long chatId) {
        if (reassigned(request, chatId)) {
            return Optional.of(REASSIGNED);
        }
        return request.isAwaitingAnswer() ? Optional.empty() : Optional.of(NOT_AWAITING);
    }

    /** The info-only update informs only while the request is still confirmed for this chat's teacher. */
    private Optional<String> infoObsoleteReason(SubstitutionRequest request, long chatId) {
        if (reassigned(request, chatId)) {
            return Optional.of(REASSIGNED);
        }
        return request.isConfirmedRequest() ? Optional.empty() : Optional.of(NOT_IN_FORCE);
    }

    /** The chat is no longer this teacher's: bound to another teacher, or not a teacher chat at all any more. */
    private boolean reassigned(SubstitutionRequest request, long chatId) {
        Optional<UUID> chatTeacher = bindings.teacherBinding(chatId).map(ChatBinding::getTeacherId);
        return chatTeacher.isEmpty() || !chatTeacher.get().equals(request.getTeacherId());
    }
}
