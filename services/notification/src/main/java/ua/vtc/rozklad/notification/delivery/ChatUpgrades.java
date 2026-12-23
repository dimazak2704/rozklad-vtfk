package ua.vtc.rozklad.notification.delivery;

import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;
import ua.vtc.rozklad.notification.binding.ChatBindings;

/**
 * A group chat became a supergroup and got a new id. The bot learns it from an update or from the answer to a failed
 * send, whichever comes first; either way the bindings and everything still queued for the chat move together, so no
 * message is left behind for a chat that is no longer bound.
 */
@Component
public class ChatUpgrades {

    private final ChatBindings bindings;
    private final OutboundMessageRepository messages;

    public ChatUpgrades(ChatBindings bindings, OutboundMessageRepository messages) {
        this.bindings = bindings;
        this.messages = messages;
    }

    /** Safe to repeat: a chat that moved already has nothing left under its old id. */
    @Transactional
    public void move(long fromChatId, long toChatId) {
        if (fromChatId == toChatId) {
            return;
        }
        bindings.migrateChat(fromChatId, toChatId)
                .forEach((oldBinding, newBinding) -> messages.moveToBinding(oldBinding, newBinding,
                        OutboundStatus.PENDING));
        messages.moveToChat(fromChatId, toChatId, OutboundStatus.PENDING);
    }
}
