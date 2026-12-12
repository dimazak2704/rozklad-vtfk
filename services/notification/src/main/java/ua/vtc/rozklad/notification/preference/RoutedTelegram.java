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
import ua.vtc.rozklad.notification.telegram.ReplyMarkup.InlineKeyboard;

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
        return enqueue(route, html, dedupKey, null);
    }

    /** The same with buttons under each message ({@code keyboard} null: none). */
    @Transactional
    public List<OutboundMessage> enqueue(Route route, String html, String dedupKey, InlineKeyboard keyboard) {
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
            if (keyboard != null) {
                draft = draft.withKeyboard(keyboard);
            }
            queued.addAll(outbox.enqueue(draft));
        }
        return queued;
    }
}
