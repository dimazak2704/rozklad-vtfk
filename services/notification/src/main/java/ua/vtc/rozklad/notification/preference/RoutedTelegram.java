package ua.vtc.rozklad.notification.preference;

import java.util.ArrayList;
import java.util.List;
import java.util.Objects;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import ua.vtc.rozklad.notification.delivery.OutboundDraft;
import ua.vtc.rozklad.notification.delivery.OutboundMessage;
import ua.vtc.rozklad.notification.delivery.Outbox;
import ua.vtc.rozklad.notification.delivery.Recipient;
import ua.vtc.rozklad.notification.preference.Route.Decision;
import ua.vtc.rozklad.notification.preference.Route.Verdict;

/**
 * Queues the Telegram part of a {@link Route}: one message per chosen chat, marked with the kind and the addressed
 * account so the worker checks the chat and the account again right before sending, and postponed to the end of
 * quiet hours when the route deferred it.
 */
@Service
public class RoutedTelegram {

    private final Outbox outbox;

    public RoutedTelegram(Outbox outbox) {
        this.outbox = outbox;
    }

    /**
     * @param html     the message (HTML, dynamic parts escaped)
     * @param dedupKey unique per notification; the chat id is appended, so a redelivered event queues nothing new
     * @return the queued messages (empty when Telegram was skipped or the message is a duplicate)
     */
    @Transactional
    public List<OutboundMessage> enqueue(Route route, String html, String dedupKey) {
        Objects.requireNonNull(dedupKey, "dedupKey");
        Decision decision = route.channel(Channel.TELEGRAM);
        if (decision.verdict() == Verdict.SKIP) {
            return List.of();
        }
        List<OutboundMessage> queued = new ArrayList<>();
        for (Recipient chat : decision.chats()) {
            OutboundDraft draft = OutboundDraft.routed(chat, route.kind().name(), route.to().accountId(), html)
                    .deferredBy(decision.delayAfter(route.decidedAt()))
                    .dedupBy(dedupKey + ":" + chat.chatId());
            queued.addAll(outbox.enqueue(draft));
        }
        return queued;
    }
}
