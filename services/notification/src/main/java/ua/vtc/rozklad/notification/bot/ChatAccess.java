package ua.vtc.rozklad.notification.bot;

import org.springframework.stereotype.Component;
import ua.vtc.rozklad.notification.binding.ChatBindings;
import ua.vtc.rozklad.notification.config.TelegramProperties;
import ua.vtc.rozklad.notification.telegram.ChatAllowlist;

/**
 * Who the bot talks to. BOUND_ONLY (default): the owner chat and chats bound through the system;
 * other chats get an answer only when they present a real binding code. OPEN: everyone. Either way a chat off
 * {@code TELEGRAM_CHAT_ALLOWLIST} (when it is set) is never talked to.
 */
@Component
public class ChatAccess {

    private final TelegramProperties telegram;
    private final ChatBindings bindings;
    private final ChatAllowlist allowlist;

    public ChatAccess(TelegramProperties telegram, ChatBindings bindings, ChatAllowlist allowlist) {
        this.telegram = telegram;
        this.bindings = bindings;
        this.allowlist = allowlist;
    }

    public boolean mayTalkTo(long chatId) {
        return allowlist.permits(chatId)
                && (telegram.access() == TelegramProperties.Access.OPEN || bindings.isKnownChat(chatId));
    }
}
